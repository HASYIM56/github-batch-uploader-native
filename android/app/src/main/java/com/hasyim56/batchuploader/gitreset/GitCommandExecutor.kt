package com.hasyim56.batchuploader.gitreset

import com.hasyim56.batchuploader.network.RetryPolicy
import org.eclipse.jgit.api.Git
import org.eclipse.jgit.api.errors.GitAPIException
import org.eclipse.jgit.api.errors.TransportException
import org.eclipse.jgit.dircache.DirCache
import org.eclipse.jgit.lib.Constants
import org.eclipse.jgit.lib.ObjectId
import org.eclipse.jgit.lib.RefUpdate
import org.eclipse.jgit.lib.Repository
import org.eclipse.jgit.revwalk.RevWalk
import org.eclipse.jgit.storage.file.FileRepositoryBuilder
import org.eclipse.jgit.transport.CredentialsProvider
import org.eclipse.jgit.transport.RefLeaseSpec
import org.eclipse.jgit.transport.RefSpec
import org.eclipse.jgit.transport.RemoteRefUpdate
import org.eclipse.jgit.transport.UsernamePasswordCredentialsProvider
import java.io.File

interface GitCommandExecutor {
    fun inspectRepository(
        repoDir: File,
        targetBranch: String,
        orphanBranchName: String,
        authCredentials: GitAuthCredentials?,
        checkRemote: Boolean = true
    ): GitRepoInspectionReport

    fun prepareRemoteWorkspaceMirror(
        workspaceDir: File,
        remoteUrl: String,
        targetBranch: String,
        authCredentials: GitAuthCredentials?
    ): File

    fun checkoutOrphan(repoDir: File, orphanBranchName: String)

    fun stageAllFiles(repoDir: File): Int

    fun createSingleInitialCommit(
        repoDir: File,
        message: String,
        authorName: String,
        authorEmail: String
    ): String

    fun validateOrphanBranchAndCommit(
        repoDir: File,
        orphanBranchName: String,
        expectedCommitSha: String
    ): Int

    fun deleteBranchSafely(
        repoDir: File,
        branchToDelete: String,
        requiredReplacementBranch: String
    ): Boolean

    fun renameBranch(
        repoDir: File,
        oldName: String,
        newName: String,
        expectedCommitSha: String
    )

    fun pushForceWithLease(
        repoDir: File,
        remoteName: String,
        branchName: String,
        expectedRemoteSha: String?,
        authCredentials: GitAuthCredentials?
    )

    fun verifyRemoteBranchHead(
        repoDir: File,
        remoteName: String,
        branchName: String,
        authCredentials: GitAuthCredentials?
    ): String?

    fun restoreBranchAfterCancellation(
        repoDir: File,
        targetBranch: String,
        orphanBranchName: String,
        oldHeadBranch: String?,
        oldHeadSha: String?,
        oldMainSha: String?,
        mainBranchExisted: Boolean
    )

    fun countWorkingTreeFiles(workTree: File): Int
}

class JGitCommandExecutor : GitCommandExecutor {

    override fun countWorkingTreeFiles(workTree: File): Int {
        if (!workTree.exists() || !workTree.isDirectory) return 0
        return workTree.walkTopDown()
            .onEnter { dir -> dir.name != Constants.DOT_GIT }
            .count { it.isFile }
    }

    override fun inspectRepository(
        repoDir: File,
        targetBranch: String,
        orphanBranchName: String,
        authCredentials: GitAuthCredentials?,
        checkRemote: Boolean
    ): GitRepoInspectionReport {
        val warnings = mutableListOf<String>()
        val blockers = mutableListOf<String>()

        if (!repoDir.exists() || !repoDir.isDirectory) {
            return GitRepoInspectionReport(
                repositoryPath = repoDir.absolutePath,
                isValidGitRepo = false,
                isBare = false,
                currentBranch = null,
                headCommitSha = null,
                hasMainBranch = false,
                mainBranchSha = null,
                hasOrphanBranchCollision = false,
                workingTreeFileCount = 0,
                uncommittedChangesCount = 0,
                untrackedCount = 0,
                conflictingCount = 0,
                hasRemoteOrigin = false,
                remoteOriginUrl = null,
                remoteAccessible = null,
                remoteMainSha = null,
                hasAuthenticationToken = authCredentials?.token?.isNotBlank() == true,
                canProceed = false,
                warnings = warnings,
                blockingReasons = listOf("Direktori repository tidak ditemukan: ${repoDir.absolutePath}")
            )
        }

        val repo = try {
            openRepository(repoDir)
        } catch (e: GitHistoryResetException) {
            return GitRepoInspectionReport(
                repositoryPath = repoDir.absolutePath,
                isValidGitRepo = false,
                isBare = false,
                currentBranch = null,
                headCommitSha = null,
                hasMainBranch = false,
                mainBranchSha = null,
                hasOrphanBranchCollision = false,
                workingTreeFileCount = countWorkingTreeFiles(repoDir),
                uncommittedChangesCount = 0,
                untrackedCount = 0,
                conflictingCount = 0,
                hasRemoteOrigin = false,
                remoteOriginUrl = null,
                remoteAccessible = null,
                remoteMainSha = null,
                hasAuthenticationToken = authCredentials?.token?.isNotBlank() == true,
                canProceed = false,
                warnings = warnings,
                blockingReasons = listOf(e.message)
            )
        }

        repo.use { repository ->
            val workTree = repository.workTree
            val fileCount = countWorkingTreeFiles(workTree)
            if (fileCount == 0) {
                blockers.add("Working tree kosong — tidak ada file proyek yang dapat dipertahankan atau di-commit.")
            }

            val git = Git(repository)
            val status = git.status().call()
            val uncommittedCount = status.uncommittedChanges.size
            val untrackedCount = status.untracked.size
            val conflictingCount = status.conflicting.size

            if (conflictingCount > 0) {
                blockers.add("Terdapat $conflictingCount file dengan konflik merge aktif. Selesaikan konflik sebelum reset history.")
            } else if (uncommittedCount > 0 || untrackedCount > 0) {
                warnings.add("Terdapat $uncommittedCount perubahan belum di-commit dan $untrackedCount file untracked; seluruhnya akan dimasukkan melalui 'git add -A'.")
            }

            val headRef = repository.exactRef(Constants.HEAD)
            val currentBranch = if (headRef != null && headRef.isSymbolic) {
                Repository.shortenRefName(headRef.target.name)
            } else {
                null
            }
            val headSha = runCatching { repository.resolve(Constants.HEAD)?.name }.getOrNull()

            val targetRef = repository.findRef(Constants.R_HEADS + targetBranch)
            val hasMainBranch = targetRef != null
            val mainSha = targetRef?.objectId?.name
            if (!hasMainBranch) {
                warnings.add("Branch lokal '$targetBranch' belum ada; branch '$orphanBranchName' akan diganti namanya menjadi '$targetBranch'.")
            }

            val orphanRef = repository.findRef(Constants.R_HEADS + orphanBranchName)
            val hasOrphanCollision = orphanRef != null
            if (hasOrphanCollision) {
                blockers.add("Branch '$orphanBranchName' sudah ada di repository lokal. Hapus atau ganti namanya agar tidak menimpa branch lain.")
            }

            val originUrl = repository.config.getString("remote", "origin", "url")?.trim()
            val hasRemoteOrigin = !originUrl.isNullOrBlank()
            if (!hasRemoteOrigin) {
                blockers.add("Remote 'origin' tidak terkonfigurasi pada repository ini.")
            }

            val isHttpRemote = isHttpOrHttpsUrl(originUrl)
            val hasAuth = authCredentials?.token?.isNotBlank() == true
            if (hasRemoteOrigin && isHttpRemote && !hasAuth) {
                blockers.add("Autentikasi GitHub (PAT) belum tersedia untuk remote HTTPS '$originUrl'.")
            }

            var remoteAccessible: Boolean? = null
            var remoteMainSha: String? = null
            if (checkRemote && hasRemoteOrigin && (!isHttpRemote || hasAuth)) {
                try {
                    val lsRemoteMap = git.lsRemote()
                        .setRemote("origin")
                        .setHeads(true)
                        .setTimeout(30)
                        .apply {
                            buildCredentialsProvider(originUrl, authCredentials)?.let { setCredentialsProvider(it) }
                        }
                        .callAsMap()
                    remoteAccessible = true
                    remoteMainSha = lsRemoteMap[Constants.R_HEADS + targetBranch]?.objectId?.name
                    if (remoteMainSha == null) {
                        warnings.add("Branch '$targetBranch' belum ada di remote 'origin'; force-with-lease akan membuat ref baru.")
                    }
                } catch (e: Exception) {
                    remoteAccessible = false
                    val mapped = mapTransportError(e, "Validasi remote 'origin' gagal")
                    blockers.add(mapped.message)
                }
            }

            return GitRepoInspectionReport(
                repositoryPath = workTree.absolutePath,
                isValidGitRepo = true,
                isBare = repository.isBare,
                currentBranch = currentBranch,
                headCommitSha = headSha,
                hasMainBranch = hasMainBranch,
                mainBranchSha = mainSha,
                hasOrphanBranchCollision = hasOrphanCollision,
                workingTreeFileCount = fileCount,
                uncommittedChangesCount = uncommittedCount,
                untrackedCount = untrackedCount,
                conflictingCount = conflictingCount,
                hasRemoteOrigin = hasRemoteOrigin,
                remoteOriginUrl = originUrl,
                remoteAccessible = remoteAccessible,
                remoteMainSha = remoteMainSha,
                hasAuthenticationToken = hasAuth || !isHttpRemote,
                canProceed = blockers.isEmpty(),
                warnings = warnings,
                blockingReasons = blockers
            )
        }
    }

    override fun prepareRemoteWorkspaceMirror(
        workspaceDir: File,
        remoteUrl: String,
        targetBranch: String,
        authCredentials: GitAuthCredentials?
    ): File {
        val cleanUrl = remoteUrl.trim()
        if (cleanUrl.isEmpty()) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.MISSING_REMOTE_ORIGIN,
                "URL remote repository tidak boleh kosong."
            )
        }
        if (isHttpOrHttpsUrl(cleanUrl) && authCredentials?.token.isNullOrBlank()) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.AUTH_FAILED,
                "Autentikasi gagal: Personal Access Token (PAT) diperlukan untuk mengakses $cleanUrl."
            )
        }

        if (workspaceDir.exists()) {
            workspaceDir.deleteRecursively()
        }
        workspaceDir.mkdirs()

        val creds = buildCredentialsProvider(cleanUrl, authCredentials)
        try {
            val cloneCmd = Git.cloneRepository()
                .setURI(cleanUrl)
                .setDirectory(workspaceDir)
                .setCloneAllBranches(false)
                .setTimeout(60)
            if (creds != null) {
                cloneCmd.setCredentialsProvider(creds)
            }
            cloneCmd.call().use { git ->
                val remoteHeads = git.lsRemote()
                    .setRemote("origin")
                    .setHeads(true)
                    .setTimeout(30)
                    .apply { if (creds != null) setCredentialsProvider(creds) }
                    .callAsMap()
                val desiredRef = Constants.R_HEADS + targetBranch
                if (remoteHeads.containsKey(desiredRef) && git.repository.branch != targetBranch) {
                    val localTargetExists = git.repository.findRef(desiredRef) != null
                    if (localTargetExists) {
                        git.checkout().setName(targetBranch).call()
                    } else {
                        git.checkout()
                            .setCreateBranch(true)
                            .setName(targetBranch)
                            .setStartPoint("origin/$targetBranch")
                            .call()
                    }
                }
            }
            return workspaceDir
        } catch (e: Exception) {
            throw mapTransportError(e, "Gagal mengkloning repository remote untuk reset history")
        }
    }

    override fun checkoutOrphan(repoDir: File, orphanBranchName: String) {
        val refName = Constants.R_HEADS + orphanBranchName
        if (!Repository.isValidRefName(refName)) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                "Nama orphan branch tidak valid: '$orphanBranchName'."
            )
        }

        openRepository(repoDir).use { repository ->
            val filesBefore = countWorkingTreeFiles(repository.workTree)
            if (filesBefore == 0) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.EMPTY_WORKING_TREE,
                    "Working tree kosong sebelum checkout orphan branch."
                )
            }
            if (repository.findRef(refName) != null) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.ORPHAN_BRANCH_EXISTS,
                    "Branch '$orphanBranchName' sudah ada. Tidak dapat menjalankan 'git checkout --orphan $orphanBranchName'."
                )
            }

            // Symbolic HEAD link implements `git checkout --orphan <branch>` cleanly for both
            // committed and unborn repositories without deleting or modifying any working tree files.
            val update = repository.updateRef(Constants.HEAD)
            update.isForceUpdate = true
            val result = update.link(refName)
            if (result != RefUpdate.Result.NEW &&
                result != RefUpdate.Result.FORCED &&
                result != RefUpdate.Result.NO_CHANGE
            ) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                    "Gagal menjalankan checkout orphan '$orphanBranchName' (status: $result)."
                )
            }

            val headAfter = repository.exactRef(Constants.HEAD)
            if (headAfter == null || !headAfter.isSymbolic || headAfter.target.name != refName) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                    "Validasi HEAD gagal setelah 'git checkout --orphan $orphanBranchName'."
                )
            }

            val filesAfter = countWorkingTreeFiles(repository.workTree)
            if (filesAfter != filesBefore) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                    "Terdeteksi perubahan jumlah file working tree saat checkout orphan ($filesBefore -> $filesAfter)."
                )
            }
        }
    }

    override fun stageAllFiles(repoDir: File): Int {
        openRepository(repoDir).use { repository ->
            val workTreeCount = countWorkingTreeFiles(repository.workTree)
            if (workTreeCount == 0) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.EMPTY_WORKING_TREE,
                    "Working tree kosong — tidak ada file untuk dimasukkan ke staging area."
                )
            }

            val git = Git(repository)
            try {
                // Stage all new and modified files
                git.add()
                    .addFilepattern(".")
                    .setUpdate(false)
                    .call()
                // Also apply deletions/modifications for previously tracked paths (`git add -A` parity)
                git.add()
                    .addFilepattern(".")
                    .setUpdate(true)
                    .call()
            } catch (e: GitAPIException) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                    "Gagal menjalankan 'git add -A': ${RetryPolicy.sanitizeDiagnosticText(e.message)}",
                    e
                )
            }

            val dirCache = DirCache.read(repository)
            val stagedCount = dirCache.entryCount
            if (stagedCount == 0) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.EMPTY_WORKING_TREE,
                    "Staging area kosong setelah 'git add -A' (periksa apakah semua file terblokir .gitignore)."
                )
            }
            return stagedCount
        }
    }

    override fun createSingleInitialCommit(
        repoDir: File,
        message: String,
        authorName: String,
        authorEmail: String
    ): String {
        val cleanMsg = message.trim().ifEmpty { GitHistoryResetConfig.DEFAULT_COMMIT_MESSAGE }
        val cleanAuthor = authorName.trim().ifEmpty { "Hasyim56 Batch Uploader" }
        val cleanEmail = authorEmail.trim().ifEmpty { "uploader@hasyim56.local" }

        openRepository(repoDir).use { repository ->
            val git = Git(repository)
            try {
                val commit = git.commit()
                    .setMessage(cleanMsg)
                    .setAuthor(cleanAuthor, cleanEmail)
                    .setCommitter(cleanAuthor, cleanEmail)
                    .setAllowEmpty(false)
                    .call()

                if (commit.parentCount != 0) {
                    throw GitHistoryResetException(
                        GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                        "Commit baru masih memiliki ${commit.parentCount} parent; orphan root commit wajib memiliki 0 parent."
                    )
                }
                return commit.id.name
            } catch (e: GitHistoryResetException) {
                throw e
            } catch (e: Exception) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                    "Gagal membuat initial commit pada orphan branch: ${RetryPolicy.sanitizeDiagnosticText(e.message)}",
                    e
                )
            }
        }
    }

    override fun validateOrphanBranchAndCommit(
        repoDir: File,
        orphanBranchName: String,
        expectedCommitSha: String
    ): Int {
        openRepository(repoDir).use { repository ->
            val ref = repository.findRef(Constants.R_HEADS + orphanBranchName)
                ?: throw GitHistoryResetException(
                    GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                    "Validasi gagal: branch pengganti '$orphanBranchName' tidak ditemukan."
                )

            val resolvedId = ref.objectId
                ?: throw GitHistoryResetException(
                    GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                    "Validasi gagal: branch '$orphanBranchName' belum memiliki commit."
                )

            if (resolvedId.name != expectedCommitSha) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                    "Validasi gagal: SHA commit '$orphanBranchName' (${resolvedId.name.take(7)}) tidak cocok dengan commit yang dibuat (${expectedCommitSha.take(7)})."
                )
            }

            RevWalk(repository).use { walk ->
                val revCommit = walk.parseCommit(resolvedId)
                if (revCommit.parentCount != 0) {
                    throw GitHistoryResetException(
                        GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                        "Validasi gagal: commit ${resolvedId.name.take(7)} memiliki ${revCommit.parentCount} parent (bukan orphan)."
                    )
                }
            }

            return countWorkingTreeFiles(repository.workTree)
        }
    }

    override fun deleteBranchSafely(
        repoDir: File,
        branchToDelete: String,
        requiredReplacementBranch: String
    ): Boolean {
        if (branchToDelete == requiredReplacementBranch) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                "Tidak dapat menghapus branch '$branchToDelete' karena identik dengan branch pengganti."
            )
        }

        openRepository(repoDir).use { repository ->
            // CRITICAL SAFETY GATE: confirm replacement branch & commit exist BEFORE deleting old target branch
            val replacementRef = repository.findRef(Constants.R_HEADS + requiredReplacementBranch)
            if (replacementRef?.objectId == null) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                    "Penghapusan '$branchToDelete' dibatalkan: branch pengganti '$requiredReplacementBranch' belum tersedia atau belum memiliki commit."
                )
            }

            val oldRef = repository.findRef(Constants.R_HEADS + branchToDelete) ?: return false
            if (oldRef.objectId == null) return false

            val git = Git(repository)
            try {
                val deleted = git.branchDelete()
                    .setBranchNames(branchToDelete)
                    .setForce(true)
                    .call()
                if (deleted.isEmpty() || repository.findRef(Constants.R_HEADS + branchToDelete) != null) {
                    throw GitHistoryResetException(
                        GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                        "Gagal menghapus referensi branch lama '$branchToDelete'."
                    )
                }
                return true
            } catch (e: GitHistoryResetException) {
                throw e
            } catch (e: Exception) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                    "Gagal menghapus branch '$branchToDelete': ${RetryPolicy.sanitizeDiagnosticText(e.message)}",
                    e
                )
            }
        }
    }

    override fun renameBranch(
        repoDir: File,
        oldName: String,
        newName: String,
        expectedCommitSha: String
    ) {
        openRepository(repoDir).use { repository ->
            if (repository.findRef(Constants.R_HEADS + oldName) == null) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                    "Branch sumber '$oldName' tidak ditemukan untuk diubah namanya menjadi '$newName'."
                )
            }
            if (repository.findRef(Constants.R_HEADS + newName) != null) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                    "Target branch '$newName' masih ada; penghapusan branch lama harus selesai sebelum rename."
                )
            }

            val git = Git(repository)
            try {
                git.branchRename()
                    .setOldName(oldName)
                    .setNewName(newName)
                    .call()

                val renamedRef = repository.findRef(Constants.R_HEADS + newName)
                    ?: throw GitHistoryResetException(
                        GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                        "Branch '$newName' tidak ditemukan setelah rename."
                    )
                if (renamedRef.objectId?.name != expectedCommitSha) {
                    throw GitHistoryResetException(
                        GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                        "SHA branch '$newName' setelah rename tidak sesuai."
                    )
                }
            } catch (e: GitHistoryResetException) {
                throw e
            } catch (e: Exception) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.BRANCH_MIGRATION_FAILED,
                    "Gagal mengubah nama branch '$oldName' menjadi '$newName': ${RetryPolicy.sanitizeDiagnosticText(e.message)}",
                    e
                )
            }
        }
    }

    override fun pushForceWithLease(
        repoDir: File,
        remoteName: String,
        branchName: String,
        expectedRemoteSha: String?,
        authCredentials: GitAuthCredentials?
    ) {
        openRepository(repoDir).use { repository ->
            val remoteUrl = repository.config.getString("remote", remoteName, "url")?.trim()
            if (remoteUrl.isNullOrBlank()) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.MISSING_REMOTE_ORIGIN,
                    "Remote '$remoteName' tidak tersedia untuk force-with-lease push."
                )
            }
            if (isHttpOrHttpsUrl(remoteUrl) && authCredentials?.token.isNullOrBlank()) {
                throw GitHistoryResetException(
                    GitHistoryResetErrorCode.AUTH_FAILED,
                    "Autentikasi gagal: Personal Access Token (PAT) diperlukan sebelum melakukan push ke $remoteUrl."
                )
            }

            val fullRef = Constants.R_HEADS + branchName
            val leaseTargetSha = expectedRemoteSha?.takeIf { it.isNotBlank() } ?: ObjectId.zeroId().name
            val leaseSpec = RefLeaseSpec(fullRef, leaseTargetSha)
            val refSpec = RefSpec("+$fullRef:$fullRef")

            val git = Git(repository)
            try {
                val pushCmd = git.push()
                    .setRemote(remoteName)
                    .setRefSpecs(refSpec)
                    .setRefLeaseSpecs(leaseSpec)
                    .setForce(true)
                    .setTimeout(60)

                buildCredentialsProvider(remoteUrl, authCredentials)?.let {
                    pushCmd.setCredentialsProvider(it)
                }

                val results = pushCmd.call()
                var anyChecked = false
                for (pushResult in results) {
                    for (update in pushResult.remoteUpdates) {
                        if (update.remoteName != fullRef) continue
                        anyChecked = true
                        when (update.status) {
                            RemoteRefUpdate.Status.OK,
                            RemoteRefUpdate.Status.UP_TO_DATE -> Unit
                            RemoteRefUpdate.Status.REJECTED_REMOTE_CHANGED -> {
                                throw GitHistoryResetException(
                                    GitHistoryResetErrorCode.REMOTE_CONFLICT,
                                    "Konflik remote (--force-with-lease): Ref '$branchName' di remote '$remoteName' telah berubah sejak inspeksi awal. Periksa ulang sebelum push."
                                )
                            }
                            RemoteRefUpdate.Status.REJECTED_NONFASTFORWARD -> {
                                throw GitHistoryResetException(
                                    GitHistoryResetErrorCode.REMOTE_CONFLICT,
                                    "Push ke '$remoteName/$branchName' ditolak (non-fast-forward)."
                                )
                            }
                            RemoteRefUpdate.Status.REJECTED_OTHER_REASON,
                            RemoteRefUpdate.Status.REJECTED_NODELETE -> {
                                val detail = RetryPolicy.sanitizeDiagnosticText(update.message ?: update.status.name)
                                throw GitHistoryResetException(
                                    GitHistoryResetErrorCode.REMOTE_CONFLICT,
                                    "Push ke '$remoteName/$branchName' ditolak oleh server remote (kemungkinan branch protection aktif): $detail"
                                )
                            }
                            else -> {
                                val detail = RetryPolicy.sanitizeDiagnosticText(update.message ?: update.status.name)
                                throw GitHistoryResetException(
                                    GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                                    "Status push tidak terduga (${update.status}): $detail"
                                )
                            }
                        }
                    }
                }
                if (!anyChecked) {
                    throw GitHistoryResetException(
                        GitHistoryResetErrorCode.GIT_COMMAND_FAILED,
                        "Remote '$remoteName' tidak mengembalikan konfirmasi pembaruan ref '$fullRef'."
                    )
                }
            } catch (e: GitHistoryResetException) {
                throw e
            } catch (e: Exception) {
                throw mapTransportError(e, "Gagal menjalankan 'git push --force-with-lease $remoteName $branchName'")
            }
        }
    }

    override fun verifyRemoteBranchHead(
        repoDir: File,
        remoteName: String,
        branchName: String,
        authCredentials: GitAuthCredentials?
    ): String? {
        openRepository(repoDir).use { repository ->
            val remoteUrl = repository.config.getString("remote", remoteName, "url")?.trim()
                ?: throw GitHistoryResetException(
                    GitHistoryResetErrorCode.MISSING_REMOTE_ORIGIN,
                    "Remote '$remoteName' tidak ditemukan."
                )
            val git = Git(repository)
            try {
                val cmd = git.lsRemote()
                    .setRemote(remoteName)
                    .setHeads(true)
                    .setTimeout(30)
                buildCredentialsProvider(remoteUrl, authCredentials)?.let { cmd.setCredentialsProvider(it) }
                val map = cmd.callAsMap()
                return map[Constants.R_HEADS + branchName]?.objectId?.name
            } catch (e: Exception) {
                throw mapTransportError(e, "Gagal memverifikasi remote branch '$branchName'")
            }
        }
    }

    override fun restoreBranchAfterCancellation(
        repoDir: File,
        targetBranch: String,
        orphanBranchName: String,
        oldHeadBranch: String?,
        oldHeadSha: String?,
        oldMainSha: String?,
        mainBranchExisted: Boolean
    ) {
        openRepository(repoDir).use { repository ->
            val targetRefName = Constants.R_HEADS + targetBranch
            val orphanRefName = Constants.R_HEADS + orphanBranchName

            // Restore target branch if it existed previously (without touching working tree files)
            if (mainBranchExisted && !oldMainSha.isNullOrBlank()) {
                val mainId = ObjectId.fromString(oldMainSha)
                val mainUpdate = repository.updateRef(targetRefName)
                mainUpdate.isForceUpdate = true
                mainUpdate.setNewObjectId(mainId)
                mainUpdate.update()
            }

            // Restore original HEAD symbolically if available (or detached SHA before deleting temp branch)
            if (!oldHeadBranch.isNullOrBlank()) {
                if (!oldHeadSha.isNullOrBlank() && repository.findRef(Constants.R_HEADS + oldHeadBranch) == null) {
                    val restoreOldBranch = repository.updateRef(Constants.R_HEADS + oldHeadBranch)
                    restoreOldBranch.isForceUpdate = true
                    restoreOldBranch.setNewObjectId(ObjectId.fromString(oldHeadSha))
                    restoreOldBranch.update()
                }
                repository.updateRef(Constants.HEAD).link(Constants.R_HEADS + oldHeadBranch)
            } else if (!oldHeadSha.isNullOrBlank()) {
                val detach = repository.updateRef(Constants.HEAD, true)
                detach.isForceUpdate = true
                detach.setNewObjectId(ObjectId.fromString(oldHeadSha))
                detach.update()
            } else if (mainBranchExisted && !oldMainSha.isNullOrBlank()) {
                repository.updateRef(Constants.HEAD).link(targetRefName)
            }

            if (!mainBranchExisted && repository.findRef(targetRefName) != null) {
                val headTarget = repository.exactRef(Constants.HEAD)?.target?.name
                if (headTarget != targetRefName) {
                    val del = repository.updateRef(targetRefName)
                    del.isForceUpdate = true
                    del.delete()
                }
            }

            // Clean up leftover temporary orphan branch if present
            if (repository.findRef(orphanRefName) != null) {
                val headTarget = repository.exactRef(Constants.HEAD)?.target?.name
                if (headTarget == orphanRefName && repository.findRef(targetRefName) != null) {
                    repository.updateRef(Constants.HEAD).link(targetRefName)
                }
                val delOrphan = repository.updateRef(orphanRefName)
                delOrphan.isForceUpdate = true
                delOrphan.delete()
            }
        }
    }

    private fun openRepository(repoDir: File): Repository {
        if (!repoDir.exists() || !repoDir.isDirectory) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.INVALID_REPOSITORY,
                "Direktori repository tidak ditemukan: ${repoDir.absolutePath}"
            )
        }
        val dotGit = if (repoDir.name == Constants.DOT_GIT) repoDir else File(repoDir, Constants.DOT_GIT)
        if (!dotGit.exists() || !dotGit.isDirectory) {
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.INVALID_REPOSITORY,
                "Folder '${repoDir.absolutePath}' bukan repository Git yang valid (.git tidak ditemukan)."
            )
        }
        val repo = FileRepositoryBuilder()
            .setGitDir(dotGit)
            .setWorkTree(dotGit.parentFile ?: repoDir)
            .setMustExist(true)
            .build()
        if (repo.isBare) {
            repo.close()
            throw GitHistoryResetException(
                GitHistoryResetErrorCode.INVALID_REPOSITORY,
                "Bare repository tidak didukung untuk proses orphan branch."
            )
        }
        return repo
    }

    private fun isHttpOrHttpsUrl(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        val lower = url.trim().lowercase()
        return lower.startsWith("http://") || lower.startsWith("https://")
    }

    private fun buildCredentialsProvider(
        remoteUrl: String?,
        authCredentials: GitAuthCredentials?
    ): CredentialsProvider? {
        if (!isHttpOrHttpsUrl(remoteUrl)) return null
        val token = authCredentials?.token?.trim().orEmpty()
        if (token.isEmpty()) return null
        val user = authCredentials?.username?.trim()?.ifEmpty { "x-access-token" } ?: "x-access-token"
        return UsernamePasswordCredentialsProvider(user, token)
    }

    private fun mapTransportError(error: Throwable, contextPrefix: String): GitHistoryResetException {
        if (error is GitHistoryResetException) return error
        val rawMsg = buildString {
            append(error.message ?: "")
            error.cause?.message?.let { append(" ").append(it) }
        }
        val safeMsg = RetryPolicy.sanitizeDiagnosticText(rawMsg)
        val lower = safeMsg.lowercase()

        val isAuthError = lower.contains("not authorized") ||
            lower.contains("authentication") ||
            lower.contains("401") ||
            lower.contains("403") ||
            lower.contains("credentials") ||
            lower.contains("invalid username or password")

        if (isAuthError) {
            return GitHistoryResetException(
                GitHistoryResetErrorCode.AUTH_FAILED,
                "Autentikasi Git remote gagal ($contextPrefix): periksa validitas dan izin write PAT GitHub Anda. ($safeMsg)",
                error
            )
        }

        if (lower.contains("non-fast-forward") || lower.contains("rejected") || lower.contains("stale info")) {
            return GitHistoryResetException(
                GitHistoryResetErrorCode.REMOTE_CONFLICT,
                "Konflik remote ($contextPrefix): $safeMsg",
                error
            )
        }

        val code = if (error is TransportException) {
            GitHistoryResetErrorCode.GIT_COMMAND_FAILED
        } else {
            GitHistoryResetErrorCode.GIT_COMMAND_FAILED
        }

        return GitHistoryResetException(
            code,
            "$contextPrefix: $safeMsg",
            error
        )
    }
}
