package com.hasyim56.batchuploader.gitreset

import com.hasyim56.batchuploader.network.RetryPolicy
import com.hasyim56.batchuploader.service.BatchUploadEventBus
import com.hasyim56.batchuploader.service.UploadBusEvent
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Orchestrates Complete Git Commit History Reset (Orphan Branch Migration) with:
 * - Strict Enable/Disable switch enforcement (disabled -> zero reset actions permitted)
 * - Double-execution guard (Mutex + AtomicBoolean)
 * - Full preflight validation (working tree, Git status, remote origin, authentication)
 * - Safe orphan workflow (`checkout --orphan latest_branch` -> `add -A` -> initial commit ->
 *   validate -> safe delete `main` -> rename `latest_branch` to `main`)
 * - Mandatory explicit user confirmation gate BEFORE `push --force-with-lease origin main`
 * - Lossless local branch rollback on cancellation or pre-push failure
 * - Structured per-stage logging and event bus progress emission
 */
class GitHistoryResetService(
    private val configStore: GitResetConfigRepository,
    private val executor: GitCommandExecutor = JGitCommandExecutor(),
    private val emitEvent: (UploadBusEvent) -> Unit = { BatchUploadEventBus.emit(it) }
) {
    private val executionMutex = Mutex()
    private val activeExecutionFlag = AtomicBoolean(false)

    @Volatile
    private var currentStage: GitResetStage = GitResetStage.IDLE

    @Volatile
    private var currentProgress: Int = 0

    @Volatile
    private var currentMessage: String = "Siap"

    @Volatile
    private var pendingSession: GitPreparedResetSession? = null

    @Volatile
    private var lastErrorCode: GitHistoryResetErrorCode? = null

    @Volatile
    private var lastErrorMessage: String? = null

    fun getConfig(): GitHistoryResetConfig = configStore.loadConfig()

    fun setEnabled(enabled: Boolean): GitHistoryResetConfig {
        val updated = configStore.setEnabled(enabled)
        if (!enabled) {
            emitLog(
                "Switch Reset Total Git Commit History DINONAKTIFKAN. Alur batch uploader tetap memakai mekanisme Git standar.",
                "info"
            )
        } else {
            emitLog(
                "Switch Reset Total Git Commit History DIAKTIFKAN. Reset hanya berjalan jika Anda memulai dan mengonfirmasi force push secara eksplisit.",
                "warn"
            )
        }
        return updated
    }

    fun updateConfig(
        enabled: Boolean? = null,
        targetBranch: String? = null,
        commitMessage: String? = null,
        localRepoPath: String? = null
    ): GitHistoryResetConfig = configStore.updateConfig(
        enabled = enabled,
        targetBranch = targetBranch,
        commitMessage = commitMessage,
        localRepoPath = localRepoPath
    )

    fun getStatusSnapshot(): GitResetStatusSnapshot {
        val cfg = configStore.loadConfig()
        return GitResetStatusSnapshot(
            enabled = cfg.enabled,
            isRunning = activeExecutionFlag.get(),
            stage = currentStage,
            progressPercent = currentProgress,
            currentMessage = currentMessage,
            pendingConfirmation = pendingSession,
            lastErrorCode = lastErrorCode,
            lastErrorMessage = lastErrorMessage
        )
    }

    suspend fun inspectRepository(
        repoDir: File,
        authCredentials: GitAuthCredentials?,
        checkRemote: Boolean = true
    ): GitRepoInspectionReport {
        val cfg = ensureSwitchEnabled()
        return acquireExecutionGuard {
            updateStage(GitResetStage.VALIDATING, 10, "Memeriksa status Git & remote repository...")
            val report = executor.inspectRepository(
                repoDir = repoDir,
                targetBranch = cfg.targetBranch,
                orphanBranchName = cfg.orphanBranchName,
                authCredentials = authCredentials,
                checkRemote = checkRemote
            )
            updateStage(GitResetStage.IDLE, 0, if (report.canProceed) "Inspeksi repository siap" else "Inspeksi menemukan kendala")
            report
        }
    }

    suspend fun prepareRemoteWorkspaceMirror(
        workspaceDir: File,
        remoteUrl: String,
        authCredentials: GitAuthCredentials?
    ): File {
        val cfg = ensureSwitchEnabled()
        return acquireExecutionGuard {
            updateStage(GitResetStage.VALIDATING, 8, "Menyiapkan mirror repository Git dari remote origin...")
            emitLog("Mengkloning '$remoteUrl' ke workspace lokal terisolasi untuk proses orphan branch...", "info")
            val dir = executor.prepareRemoteWorkspaceMirror(
                workspaceDir = workspaceDir,
                remoteUrl = remoteUrl,
                targetBranch = cfg.targetBranch,
                authCredentials = authCredentials
            )
            emitLog("Mirror workspace siap di '${dir.absolutePath}'.", "success")
            dir
        }
    }

    /**
     * Phase 1: Validates repository, runs `git checkout --orphan latest_branch`, `git add -A`,
     * single initial commit, validates new branch/commit, safely deletes old `main` (if present),
     * renames `latest_branch` -> `main`, and PAUSES at `AWAITING_CONFIRMATION` BEFORE force push.
     */
    suspend fun prepareOrphanHistoryReset(
        repoDir: File,
        authCredentials: GitAuthCredentials?,
        commitMessageOverride: String? = null,
        authorName: String = "Hasyim56 Batch Uploader",
        authorEmail: String = "uploader@hasyim56.local"
    ): GitPreparedResetSession {
        val cfg = ensureSwitchEnabled()
        if (pendingSession != null) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.ALREADY_RUNNING,
                "Masih terdapat sesi reset history yang menunggu konfirmasi force push. Konfirmasi atau batalkan sesi sebelumnya terlebih dahulu."
            )
        }

        return acquireExecutionGuard {
            val sessionId = "gitreset-${UUID.randomUUID().toString().take(8)}"
            val logs = mutableListOf<String>()
            var preflight: GitRepoInspectionReport? = null
            var orphanCheckedOut = false
            var branchMigrationAttempted = false

            fun logStep(msg: String, type: String = "info") {
                logs.add(msg)
                emitLog(msg, type)
            }

            try {
                lastErrorCode = null
                lastErrorMessage = null

                // Stage 1: Validate repo, working tree, remote origin, auth, and Git status
                updateStage(GitResetStage.VALIDATING, 10, "Memvalidasi repository Git, working tree & remote origin...", sessionId)
                logStep("Tahap 1/7: Memeriksa status Git dan koneksi remote 'origin'...")

                val report = executor.inspectRepository(
                    repoDir = repoDir,
                    targetBranch = cfg.targetBranch,
                    orphanBranchName = cfg.orphanBranchName,
                    authCredentials = authCredentials,
                    checkRemote = true
                )
                preflight = report

                for (warning in report.warnings) {
                    logStep("Peringatan inspeksi: $warning", "warn")
                }
                if (!report.canProceed) {
                    val reasonText = report.blockingReasons.joinToString(" | ")
                    val code = classifyBlockerCode(report)
                    throw GitHistoryResetException(code, reasonText)
                }

                val remoteUrl = report.remoteOriginUrl
                    ?: throw GitHistoryResetException(
                        GitHistoryResetErrorCode.MISSING_REMOTE_ORIGIN,
                        "Remote 'origin' tidak tersedia."
                    )

                // Stage 2: git checkout --orphan latest_branch
                updateStage(
                    GitResetStage.CHECKOUT_ORPHAN,
                    25,
                    "Menjalankan git checkout --orphan ${cfg.orphanBranchName}...",
                    sessionId
                )
                logStep("Tahap 2/7: Menjalankan 'git checkout --orphan ${cfg.orphanBranchName}' (mempertahankan ${report.workingTreeFileCount} file proyek)...")
                executor.checkoutOrphan(repoDir, cfg.orphanBranchName)
                orphanCheckedOut = true

                // Stage 3: git add -A
                updateStage(GitResetStage.STAGING_ALL, 40, "Memasukkan seluruh file proyek (git add -A)...", sessionId)
                logStep("Tahap 3/7: Menjalankan 'git add -A' ke staging area...")
                val stagedCount = executor.stageAllFiles(repoDir)
                logStep("Staging selesai: $stagedCount file dimasukkan ke staging area.", "success")

                // Stage 4: Single initial commit
                val effectiveCommitMessage = commitMessageOverride?.trim()?.takeIf { it.isNotEmpty() }
                    ?: cfg.commitMessage
                updateStage(GitResetStage.COMMITTING, 55, "Membuat satu initial commit baru...", sessionId)
                logStep("Tahap 4/7: Membuat single initial commit baru (orphan root commit)...")
                val newCommitSha = executor.createSingleInitialCommit(
                    repoDir = repoDir,
                    message = effectiveCommitMessage,
                    authorName = authorName,
                    authorEmail = authorEmail
                )
                logStep("Initial commit baru berhasil dibuat: ${newCommitSha.take(7)} (0 parent).", "success")

                // Stage 5: Validate new branch & commit before touching old main branch
                updateStage(GitResetStage.VALIDATING_COMMIT, 65, "Memvalidasi orphan branch & commit baru...", sessionId)
                logStep("Tahap 5/7: Memvalidasi branch '${cfg.orphanBranchName}' dan integritas working tree...")
                val filesAfterCommit = executor.validateOrphanBranchAndCommit(
                    repoDir = repoDir,
                    orphanBranchName = cfg.orphanBranchName,
                    expectedCommitSha = newCommitSha
                )
                logStep("Validasi sukses: '${cfg.orphanBranchName}' siap dengan $filesAfterCommit file.", "success")

                // Stage 6: Safely delete old target branch (`main`) after verifying replacement exists
                branchMigrationAttempted = true
                updateStage(
                    GitResetStage.DELETING_OLD_BRANCH,
                    75,
                    "Menghapus referensi branch lama '${cfg.targetBranch}' secara aman...",
                    sessionId
                )
                val deletedOldMain = executor.deleteBranchSafely(
                    repoDir = repoDir,
                    branchToDelete = cfg.targetBranch,
                    requiredReplacementBranch = cfg.orphanBranchName
                )
                if (deletedOldMain) {
                    logStep("Tahap 6/7: Referensi branch lama '${cfg.targetBranch}' (${report.mainBranchSha?.take(7)}) berhasil dihapus setelah verifikasi '${cfg.orphanBranchName}'.", "info")
                } else {
                    logStep("Tahap 6/7: Branch lama '${cfg.targetBranch}' tidak ditemukan — melewati penghapusan dengan aman.", "warn")
                }

                // Stage 7: Rename `latest_branch` -> `main`
                updateStage(
                    GitResetStage.RENAMING_BRANCH,
                    82,
                    "Mengubah nama '${cfg.orphanBranchName}' menjadi '${cfg.targetBranch}'...",
                    sessionId
                )
                executor.renameBranch(
                    repoDir = repoDir,
                    oldName = cfg.orphanBranchName,
                    newName = cfg.targetBranch,
                    expectedCommitSha = newCommitSha
                )
                logStep("Tahap 7/7: Orphan branch berhasil diubah namanya menjadi '${cfg.targetBranch}' (${newCommitSha.take(7)}).", "success")

                // Mandatory explicit confirmation gate BEFORE force push
                val prepared = GitPreparedResetSession(
                    sessionId = sessionId,
                    confirmationToken = UUID.randomUUID().toString(),
                    repositoryPath = report.repositoryPath,
                    orphanBranchName = cfg.orphanBranchName,
                    targetBranch = cfg.targetBranch,
                    remoteOriginUrl = remoteUrl,
                    oldLocalMainSha = report.mainBranchSha,
                    oldHeadBranch = report.currentBranch,
                    oldHeadSha = report.headCommitSha,
                    expectedRemoteMainSha = report.remoteMainSha,
                    newCommitSha = newCommitSha,
                    stagedFilesCount = stagedCount,
                    workingTreeFilesBefore = report.workingTreeFileCount,
                    workingTreeFilesAfter = filesAfterCommit,
                    mainBranchExisted = report.hasMainBranch,
                    uncommittedMergedCount = report.uncommittedChangesCount + report.untrackedCount,
                    createdAtMs = System.currentTimeMillis()
                )
                pendingSession = prepared
                updateStage(
                    GitResetStage.AWAITING_CONFIRMATION,
                    85,
                    "Menunggu konfirmasi eksplisit pengguna sebelum 'git push --force-with-lease origin ${cfg.targetBranch}'...",
                    sessionId
                )
                logStep("MENUNGGU KONFIRMASI: Siap menjalankan 'git push --force-with-lease origin ${cfg.targetBranch}'. Riwayat commit di remote belum diubah.", "warn")
                prepared
            } catch (e: Exception) {
                if (orphanCheckedOut || branchMigrationAttempted) {
                    runCatching {
                        executor.restoreBranchAfterCancellation(
                            repoDir = repoDir,
                            targetBranch = cfg.targetBranch,
                            orphanBranchName = cfg.orphanBranchName,
                            oldHeadBranch = preflight?.currentBranch,
                            oldHeadSha = preflight?.headCommitSha,
                            oldMainSha = preflight?.mainBranchSha,
                            mainBranchExisted = preflight?.hasMainBranch ?: false
                        )
                        emitLog("Rollback lokal selesai: referensi branch dikembalikan tanpa menghapus file proyek.", "warn")
                    }
                }
                val resetEx = if (e is GitHistoryResetException) {
                    e
                } else {
                    GitHistoryResetException(
                        GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                        RetryPolicy.sanitizeDiagnosticText(e.message ?: "Gagal menyiapkan orphan branch"),
                        e
                    )
                }
                lastErrorCode = resetEx.errorCode
                lastErrorMessage = resetEx.message
                updateStage(GitResetStage.FAILED, 0, resetEx.message, sessionId, resetEx.errorCode)
                emitLog("Reset history gagal (${resetEx.errorCode}): ${resetEx.message}", "error")
                throw resetEx
            }
        }
    }

    /**
     * Phase 2: Executes `git push --force-with-lease origin main` ONLY after switch check
     * and explicit user confirmation token verification.
     */
    suspend fun confirmAndForcePushWithLease(
        confirmationToken: String,
        authCredentials: GitAuthCredentials?
    ): GitResetExecutionResult {
        val cfg = ensureSwitchEnabled()
        val session = pendingSession
            ?: throw GitHistoryResetException(
                GitHistoryResetErrorCode.CONFIRMATION_REQUIRED,
                "Tidak ada proses reset history yang menunggu konfirmasi. Jalankan tahap persiapan terlebih dahulu."
            )

        if (confirmationToken.isBlank() || confirmationToken != session.confirmationToken) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.CONFIRMATION_MISMATCH,
                "Token konfirmasi eksplisit tidak cocok. Force push dibatalkan demi keamanan."
            )
        }

        return acquireExecutionGuard {
            val logs = mutableListOf<String>()
            val repoDir = File(session.repositoryPath)
            fun logStep(msg: String, type: String = "info") {
                logs.add(msg)
                emitLog(msg, type)
            }

            try {
                lastErrorCode = null
                lastErrorMessage = null

                updateStage(
                    GitResetStage.PUSHING_FORCE_WITH_LEASE,
                    92,
                    "Menjalankan git push --force-with-lease origin ${session.targetBranch}...",
                    session.sessionId
                )
                logStep("Konfirmasi diterima. Menjalankan 'git push --force-with-lease origin ${session.targetBranch}'...")

                executor.pushForceWithLease(
                    repoDir = repoDir,
                    remoteName = "origin",
                    branchName = session.targetBranch,
                    expectedRemoteSha = session.expectedRemoteMainSha,
                    authCredentials = authCredentials
                )

                updateStage(
                    GitResetStage.VERIFYING_REMOTE,
                    97,
                    "Memverifikasi HEAD branch remote '${session.targetBranch}'...",
                    session.sessionId
                )
                val remoteHeadSha = executor.verifyRemoteBranchHead(
                    repoDir = repoDir,
                    remoteName = "origin",
                    branchName = session.targetBranch,
                    authCredentials = authCredentials
                )
                val remoteVerified = remoteHeadSha == session.newCommitSha
                if (!remoteVerified) {
                    throw GitHistoryResetException(
                        GitHistoryResetErrorCode.REMOTE_CONFLICT,
                        "Verifikasi remote gagal: HEAD remote (${remoteHeadSha?.take(7) ?: "null"}) tidak cocok dengan commit baru (${session.newCommitSha.take(7)})."
                    )
                }

                val filesAfterPush = executor.countWorkingTreeFiles(repoDir)
                val summary = "Riwayat commit '${session.targetBranch}' di-reset menjadi 1 initial commit (${session.newCommitSha.take(7)}) dengan $filesAfterPush file dipertahankan."
                configStore.recordLastReset(session.newCommitSha, summary)
                pendingSession = null

                updateStage(GitResetStage.COMPLETED, 100, summary, session.sessionId)
                logStep("SUKSES: $summary", "success")

                GitResetExecutionResult(
                    success = true,
                    stage = GitResetStage.COMPLETED,
                    sessionId = session.sessionId,
                    repositoryPath = session.repositoryPath,
                    targetBranch = session.targetBranch,
                    orphanBranchName = session.orphanBranchName,
                    previousMainSha = session.oldLocalMainSha ?: session.expectedRemoteMainSha,
                    newCommitSha = session.newCommitSha,
                    remoteOriginUrl = session.remoteOriginUrl,
                    remoteVerified = true,
                    filesPreservedCount = filesAfterPush,
                    logs = logs,
                    message = summary
                )
            } catch (e: Exception) {
                val resetEx = if (e is GitHistoryResetException) {
                    e
                } else {
                    GitHistoryResetException(
                        GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                        RetryPolicy.sanitizeDiagnosticText(e.message ?: "Force-with-lease push gagal"),
                        e
                    )
                }
                lastErrorCode = resetEx.errorCode
                lastErrorMessage = resetEx.message
                updateStage(GitResetStage.FAILED, 0, resetEx.message, session.sessionId, resetEx.errorCode)
                emitLog("Force-with-lease push gagal (${resetEx.errorCode}): ${resetEx.message}", "error")
                throw resetEx
            }
        }
    }

    /**
     * Cancels a prepared reset session and cleanly restores the local branch references
     * without touching or deleting any project files in the working tree.
     */
    suspend fun cancelPreparedReset(): GitResetStatusSnapshot {
        return acquireExecutionGuard {
            val session = pendingSession
            if (session != null) {
                runCatching {
                    executor.restoreBranchAfterCancellation(
                        repoDir = File(session.repositoryPath),
                        targetBranch = session.targetBranch,
                        orphanBranchName = session.orphanBranchName,
                        oldHeadBranch = session.oldHeadBranch,
                        oldHeadSha = session.oldHeadSha,
                        oldMainSha = session.oldLocalMainSha,
                        mainBranchExisted = session.mainBranchExisted
                    )
                }
                pendingSession = null
                updateStage(
                    GitResetStage.CANCELLED,
                    0,
                    "Reset history dibatalkan sebelum force push. Branch lokal dan file proyek tetap utuh.",
                    session.sessionId
                )
                emitLog("Konfirmasi force push dibatalkan oleh pengguna; riwayat remote & file lokal tetap aman.", "warn")
            } else {
                updateStage(GitResetStage.IDLE, 0, "Tidak ada sesi aktif")
            }
            getStatusSnapshot()
        }
    }

    private fun ensureSwitchEnabled(): GitHistoryResetConfig {
        val cfg = configStore.loadConfig()
        if (!cfg.enabled) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.SWITCH_DISABLED,
                "Switch Reset Total Git Commit History sedang NONAKTIF. Aktifkan switch terlebih dahulu untuk menggunakan fitur ini."
            )
        }
        return cfg
    }

    private suspend fun <T> acquireExecutionGuard(block: suspend () -> T): T {
        if (!activeExecutionFlag.compareAndSet(false, true)) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.ALREADY_RUNNING,
                "Proses Reset Total Git Commit History sedang berjalan. Eksekusi ganda dicegah otomatis."
            )
        }
        return try {
            executionMutex.withLock {
                block()
            }
        } finally {
            activeExecutionFlag.set(false)
        }
    }

    private fun classifyBlockerCode(report: GitRepoInspectionReport): GitHistoryResetErrorCode {
        val joined = report.blockingReasons.joinToString(" ").lowercase()
        return when {
            !report.isValidGitRepo -> GitHistoryResetErrorCode.INVALID_REPOSITORY
            report.workingTreeFileCount == 0 -> GitHistoryResetErrorCode.EMPTY_WORKING_TREE
            report.conflictingCount > 0 -> GitHistoryResetErrorCode.MERGE_CONFLICT_ACTIVE
            !report.hasRemoteOrigin -> GitHistoryResetErrorCode.MISSING_REMOTE_ORIGIN
            report.hasOrphanBranchCollision -> GitHistoryResetErrorCode.ORPHAN_BRANCH_EXISTS
            joined.contains("autentikasi") || joined.contains("pat") -> GitHistoryResetErrorCode.AUTH_FAILED
            else -> GitHistoryResetErrorCode.GIT_COMMAND_FAILED
        }
    }

    private fun updateStage(
        stage: GitResetStage,
        progress: Int,
        message: String,
        sessionId: String? = null,
        errorCode: GitHistoryResetErrorCode? = null
    ) {
        currentStage = stage
        currentProgress = progress.coerceIn(0, 100)
        currentMessage = message
        val session = pendingSession
        emitEvent(
            UploadBusEvent.GitResetProgress(
                sessionId = sessionId ?: session?.sessionId ?: "gitreset",
                stage = stage.name,
                progressPercent = currentProgress,
                message = message,
                newCommitSha = session?.newCommitSha,
                targetBranch = session?.targetBranch ?: configStore.loadConfig().targetBranch,
                awaitingConfirmation = stage == GitResetStage.AWAITING_CONFIRMATION,
                confirmationToken = if (stage == GitResetStage.AWAITING_CONFIRMATION) session?.confirmationToken else null,
                errorCode = errorCode?.name
            )
        )
    }

    private fun emitLog(message: String, type: String) {
        emitEvent(UploadBusEvent.Log("[Git Reset] $message", type))
    }
}
