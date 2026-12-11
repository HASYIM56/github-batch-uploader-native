package com.hasyim56.batchuploader

import com.hasyim56.batchuploader.gitreset.GitAuthCredentials
import com.hasyim56.batchuploader.gitreset.GitCommandExecutor
import com.hasyim56.batchuploader.gitreset.GitHistoryResetConfig
import com.hasyim56.batchuploader.gitreset.GitHistoryResetErrorCode
import com.hasyim56.batchuploader.gitreset.GitHistoryResetException
import com.hasyim56.batchuploader.gitreset.GitHistoryResetService
import com.hasyim56.batchuploader.gitreset.GitResetConfigRepository
import com.hasyim56.batchuploader.gitreset.GitResetStage
import com.hasyim56.batchuploader.gitreset.JGitCommandExecutor
import com.hasyim56.batchuploader.service.UploadBusEvent
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.eclipse.jgit.api.Git
import org.eclipse.jgit.lib.Constants
import org.eclipse.jgit.lib.ObjectId
import org.eclipse.jgit.revwalk.RevWalk
import org.eclipse.jgit.storage.file.FileRepositoryBuilder
import org.eclipse.jgit.transport.RefSpec
import org.eclipse.jgit.transport.URIish
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class GitHistoryResetUnitTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private class InMemoryResetConfigStore(
        initial: GitHistoryResetConfig = GitHistoryResetConfig()
    ) : GitResetConfigRepository {
        private var current: GitHistoryResetConfig = initial

        override fun loadConfig(): GitHistoryResetConfig = current

        override fun setEnabled(enabled: Boolean): GitHistoryResetConfig {
            current = current.copy(enabled = enabled, lastUpdatedAt = System.currentTimeMillis())
            return current
        }

        override fun updateConfig(
            enabled: Boolean?,
            targetBranch: String?,
            commitMessage: String?,
            localRepoPath: String?
        ): GitHistoryResetConfig {
            current = current.copy(
                enabled = enabled ?: current.enabled,
                targetBranch = targetBranch?.trim()?.ifEmpty { null } ?: current.targetBranch,
                commitMessage = commitMessage?.trim()?.ifEmpty { null } ?: current.commitMessage,
                localRepoPath = localRepoPath?.trim() ?: current.localRepoPath,
                lastUpdatedAt = System.currentTimeMillis()
            )
            return current
        }

        override fun recordLastReset(commitSha: String, summary: String): GitHistoryResetConfig {
            current = current.copy(
                lastResetCommitSha = commitSha,
                lastResetAt = System.currentTimeMillis(),
                lastResetSummary = summary
            )
            return current
        }
    }

    private data class RepoFixture(
        val bareRemoteDir: File,
        val localRepoDir: File,
        val initialCommitShas: List<String>
    )

    private fun createBareRemoteAndLocalRepo(
        initialBranch: String = "main",
        commitCount: Int = 3
    ): RepoFixture {
        val bareDir = tempFolder.newFolder("bare_${System.nanoTime()}")
        Git.init().setBare(true).setInitialBranch(initialBranch).setDirectory(bareDir).call().close()

        val localDir = tempFolder.newFolder("local_${System.nanoTime()}")
        val shas = mutableListOf<String>()
        Git.init().setInitialBranch(initialBranch).setDirectory(localDir).call().use { git ->
            val config = git.repository.config
            config.setString("remote", "origin", "url", bareDir.toURI().toString())
            config.setString("remote", "origin", "fetch", "+refs/heads/*:refs/remotes/origin/*")
            config.save()

            val readme = File(localDir, "README.md")
            val nestedDir = File(localDir, "src/main/kotlin")
            nestedDir.mkdirs()
            val nestedFile = File(nestedDir, "App.kt")

            for (i in 1..commitCount) {
                readme.writeText("# Project v$i\nHistory line $i\n", Charsets.UTF_8)
                nestedFile.writeText("package demo\nfun version() = $i\n", Charsets.UTF_8)
                git.add().addFilepattern(".").call()
                val rev = git.commit()
                    .setMessage("feat: commit #$i")
                    .setAuthor("Test", "test@hasyim56.local")
                    .setCommitter("Test", "test@hasyim56.local")
                    .call()
                shas.add(rev.id.name)
            }

            git.push()
                .setRemote("origin")
                .setRefSpecs(RefSpec("${Constants.R_HEADS}$initialBranch:${Constants.R_HEADS}$initialBranch"))
                .call()
        }
        return RepoFixture(bareDir, localDir, shas)
    }

    private fun countCommitsOnRemoteBranch(bareDir: File, branch: String): Pair<Int, String?> {
        val repo = FileRepositoryBuilder().setGitDir(bareDir).setBare().build()
        return repo.use { r ->
            val ref = r.findRef(Constants.R_HEADS + branch) ?: return@use 0 to null
            val headId = ref.objectId ?: return@use 0 to null
            var count = 0
            RevWalk(r).use { walk ->
                walk.markStart(walk.parseCommit(headId))
                for (c in walk) {
                    count++
                }
            }
            count to headId.name
        }
    }

    private fun countCommitsOnLocalBranch(localDir: File, branch: String): Pair<Int, String?> {
        val repo = FileRepositoryBuilder()
            .setGitDir(File(localDir, ".git"))
            .setWorkTree(localDir)
            .build()
        return repo.use { r ->
            val ref = r.findRef(Constants.R_HEADS + branch) ?: return@use 0 to null
            val headId = ref.objectId ?: return@use 0 to null
            var count = 0
            RevWalk(r).use { walk ->
                walk.markStart(walk.parseCommit(headId))
                for (c in walk) {
                    count++
                }
            }
            count to headId.name
        }
    }

    @Test
    fun disabledSwitchIsDefaultAndBlocksAllResetActionsWithoutAlteringHistoryOrFiles() = runBlocking {
        val fixture = createBareRemoteAndLocalRepo(initialBranch = "main", commitCount = 3)
        val store = InMemoryResetConfigStore()
        val events = mutableListOf<UploadBusEvent>()
        val service = GitHistoryResetService(store, JGitCommandExecutor()) { events.add(it) }

        assertFalse("Default switch must be disabled", service.getConfig().enabled)

        var inspectError: GitHistoryResetException? = null
        try {
            service.inspectRepository(fixture.localRepoDir, null)
        } catch (e: GitHistoryResetException) {
            inspectError = e
        }
        assertEquals(GitHistoryResetErrorCode.SWITCH_DISABLED, inspectError?.errorCode)

        var prepareError: GitHistoryResetException? = null
        try {
            service.prepareOrphanHistoryReset(fixture.localRepoDir, null)
        } catch (e: GitHistoryResetException) {
            prepareError = e
        }
        assertEquals(GitHistoryResetErrorCode.SWITCH_DISABLED, prepareError?.errorCode)

        val (localCountAfter, localHeadAfter) = countCommitsOnLocalBranch(fixture.localRepoDir, "main")
        val (remoteCountAfter, remoteHeadAfter) = countCommitsOnRemoteBranch(fixture.bareRemoteDir, "main")
        assertEquals(3, localCountAfter)
        assertEquals(3, remoteCountAfter)
        assertEquals(fixture.initialCommitShas.last(), localHeadAfter)
        assertEquals(fixture.initialCommitShas.last(), remoteHeadAfter)
        assertEquals("# Project v3\nHistory line 3\n", File(fixture.localRepoDir, "README.md").readText())
    }

    @Test
    fun fullOrphanMigrationPreservesAllFilesMergesUncommittedChangesAndResetsRemoteOnConfirm() = runBlocking {
        val fixture = createBareRemoteAndLocalRepo(initialBranch = "main", commitCount = 4)
        // Add uncommitted modification AND untracked nested file — must NOT be lost
        File(fixture.localRepoDir, "README.md").writeText("# Latest Uncommitted State\n", Charsets.UTF_8)
        val extraDir = File(fixture.localRepoDir, "docs/sub")
        extraDir.mkdirs()
        val untrackedFile = File(extraDir, "guide.txt")
        untrackedFile.writeText("Preserve me completely", Charsets.UTF_8)

        val store = InMemoryResetConfigStore(GitHistoryResetConfig(enabled = true))
        val events = mutableListOf<UploadBusEvent>()
        val service = GitHistoryResetService(store, JGitCommandExecutor()) { events.add(it) }

        val prepared = service.prepareOrphanHistoryReset(
            repoDir = fixture.localRepoDir,
            authCredentials = null,
            commitMessageOverride = "chore: fresh orphan root"
        )

        // Must pause at AWAITING_CONFIRMATION before force push
        assertEquals(GitResetStage.AWAITING_CONFIRMATION, service.getStatusSnapshot().stage)
        assertEquals("main", prepared.targetBranch)
        assertEquals("latest_branch", prepared.orphanBranchName)
        assertTrue(prepared.mainBranchExisted)
        assertEquals(fixture.initialCommitShas.last(), prepared.oldLocalMainSha)
        assertTrue(prepared.uncommittedMergedCount >= 2)
        assertEquals(3, prepared.workingTreeFilesBefore)
        assertEquals(3, prepared.workingTreeFilesAfter)

        // Before confirmation: remote MUST still hold original 4 commits!
        val (remoteCountBeforeConfirm, remoteHeadBeforeConfirm) =
            countCommitsOnRemoteBranch(fixture.bareRemoteDir, "main")
        assertEquals(4, remoteCountBeforeConfirm)
        assertEquals(fixture.initialCommitShas.last(), remoteHeadBeforeConfirm)

        // Confirm explicit push --force-with-lease
        val result = service.confirmAndForcePushWithLease(prepared.confirmationToken, null)
        assertTrue(result.success)
        assertTrue(result.remoteVerified)
        assertEquals(GitResetStage.COMPLETED, result.stage)
        assertEquals(prepared.newCommitSha, result.newCommitSha)
        assertEquals(3, result.filesPreservedCount)

        // Verify local AND remote now have strictly 1 commit (0 parents)
        val (localCountAfter, localHeadAfter) = countCommitsOnLocalBranch(fixture.localRepoDir, "main")
        val (remoteCountAfter, remoteHeadAfter) = countCommitsOnRemoteBranch(fixture.bareRemoteDir, "main")
        assertEquals(1, localCountAfter)
        assertEquals(1, remoteCountAfter)
        assertEquals(prepared.newCommitSha, localHeadAfter)
        assertEquals(prepared.newCommitSha, remoteHeadAfter)
        assertNotEquals(fixture.initialCommitShas.last(), remoteHeadAfter)

        // Verify temporary `latest_branch` is gone after rename to `main`
        FileRepositoryBuilder().setGitDir(File(fixture.localRepoDir, ".git")).setWorkTree(fixture.localRepoDir).build().use { r ->
            assertNull(r.findRef(Constants.R_HEADS + "latest_branch"))
            val commit = RevWalk(r).parseCommit(ObjectId.fromString(prepared.newCommitSha))
            assertEquals(0, commit.parentCount)
            assertEquals("chore: fresh orphan root", commit.fullMessage)
        }

        // Verify all working tree files & uncommitted edits survived untouched
        assertEquals("# Latest Uncommitted State\n", File(fixture.localRepoDir, "README.md").readText())
        assertEquals("package demo\nfun version() = 4\n", File(fixture.localRepoDir, "src/main/kotlin/App.kt").readText())
        assertEquals("Preserve me completely", untrackedFile.readText())
    }

    @Test
    fun handlesRepositoryWithoutMainBranchGracefully() = runBlocking {
        val fixture = createBareRemoteAndLocalRepo(initialBranch = "develop", commitCount = 2)
        val store = InMemoryResetConfigStore(GitHistoryResetConfig(enabled = true))
        val service = GitHistoryResetService(store, JGitCommandExecutor()) {}

        val inspection = service.inspectRepository(fixture.localRepoDir, null)
        assertTrue(inspection.canProceed)
        assertFalse(inspection.hasMainBranch)
        assertEquals("develop", inspection.currentBranch)

        val prepared = service.prepareOrphanHistoryReset(fixture.localRepoDir, null)
        assertFalse(prepared.mainBranchExisted)
        assertEquals("main", prepared.targetBranch)

        val result = service.confirmAndForcePushWithLease(prepared.confirmationToken, null)
        assertTrue(result.success)
        assertTrue(result.remoteVerified)

        val (remoteMainCount, remoteMainSha) = countCommitsOnRemoteBranch(fixture.bareRemoteDir, "main")
        assertEquals(1, remoteMainCount)
        assertEquals(prepared.newCommitSha, remoteMainSha)
    }

    @Test
    fun handlesUnbornEmptyHistoryRepositoryWithProjectFiles() = runBlocking {
        val bareDir = tempFolder.newFolder("bare_unborn_${System.nanoTime()}")
        Git.init().setBare(true).setInitialBranch("main").setDirectory(bareDir).call().close()

        val localDir = tempFolder.newFolder("local_unborn_${System.nanoTime()}")
        Git.init().setInitialBranch("main").setDirectory(localDir).call().use { git ->
            git.repository.config.apply {
                setString("remote", "origin", "url", bareDir.toURI().toString())
                save()
            }
        }
        File(localDir, "hello.txt").writeText("unborn project file", Charsets.UTF_8)

        val store = InMemoryResetConfigStore(GitHistoryResetConfig(enabled = true))
        val service = GitHistoryResetService(store, JGitCommandExecutor()) {}

        val prepared = service.prepareOrphanHistoryReset(localDir, null)
        val result = service.confirmAndForcePushWithLease(prepared.confirmationToken, null)
        assertTrue(result.success)

        val (remoteCount, remoteSha) = countCommitsOnRemoteBranch(bareDir, "main")
        assertEquals(1, remoteCount)
        assertEquals(prepared.newCommitSha, remoteSha)
        assertEquals("unborn project file", File(localDir, "hello.txt").readText())
    }

    @Test
    fun rejectsEmptyWorkingTreeMissingOriginAndHttpsWithoutPat() = runBlocking {
        // 1. Empty working tree
        val bareEmpty = tempFolder.newFolder("bare_empty_${System.nanoTime()}")
        Git.init().setBare(true).setInitialBranch("main").setDirectory(bareEmpty).call().close()
        val emptyLocal = tempFolder.newFolder("local_empty_${System.nanoTime()}")
        Git.init().setInitialBranch("main").setDirectory(emptyLocal).call().use { git ->
            git.repository.config.apply {
                setString("remote", "origin", "url", bareEmpty.toURI().toString())
                save()
            }
        }

        val store = InMemoryResetConfigStore(GitHistoryResetConfig(enabled = true))
        val service = GitHistoryResetService(store, JGitCommandExecutor()) {}

        var emptyErr: GitHistoryResetException? = null
        try {
            service.prepareOrphanHistoryReset(emptyLocal, null)
        } catch (e: GitHistoryResetException) {
            emptyErr = e
        }
        assertEquals(GitHistoryResetErrorCode.EMPTY_WORKING_TREE, emptyErr?.errorCode)

        // 2. Missing origin remote
        val noRemoteLocal = tempFolder.newFolder("local_noremote_${System.nanoTime()}")
        Git.init().setInitialBranch("main").setDirectory(noRemoteLocal).call().close()
        File(noRemoteLocal, "index.kt").writeText("fun main() {}", Charsets.UTF_8)

        var remoteErr: GitHistoryResetException? = null
        try {
            service.prepareOrphanHistoryReset(noRemoteLocal, null)
        } catch (e: GitHistoryResetException) {
            remoteErr = e
        }
        assertEquals(GitHistoryResetErrorCode.MISSING_REMOTE_ORIGIN, remoteErr?.errorCode)

        // 3. HTTPS remote without PAT authentication
        val httpsLocal = tempFolder.newFolder("local_https_${System.nanoTime()}")
        Git.init().setInitialBranch("main").setDirectory(httpsLocal).call().use { git ->
            git.remoteSetUrl().setRemoteName("origin").setRemoteUri(URIish("https://github.com/hasyim56/demo.git")).call()
        }
        File(httpsLocal, "index.kt").writeText("fun main() {}", Charsets.UTF_8)

        var authErr: GitHistoryResetException? = null
        try {
            service.prepareOrphanHistoryReset(httpsLocal, GitAuthCredentials(token = ""))
        } catch (e: GitHistoryResetException) {
            authErr = e
        }
        assertEquals(GitHistoryResetErrorCode.AUTH_FAILED, authErr?.errorCode)
    }

    @Test
    fun forceWithLeaseRejectsRemoteConflictWhenRemoteAdvancedAfterInspection() = runBlocking {
        val fixture = createBareRemoteAndLocalRepo(initialBranch = "main", commitCount = 2)
        val store = InMemoryResetConfigStore(GitHistoryResetConfig(enabled = true))
        val service = GitHistoryResetService(store, JGitCommandExecutor()) {}

        val prepared = service.prepareOrphanHistoryReset(fixture.localRepoDir, null)

        // Simulate concurrent push by another collaborator to the bare remote AFTER prepare
        val otherClone = tempFolder.newFolder("other_collab_${System.nanoTime()}")
        Git.cloneRepository()
            .setURI(fixture.bareRemoteDir.toURI().toString())
            .setDirectory(otherClone)
            .call().use { otherGit ->
                File(otherClone, "COLLABORATOR.txt").writeText("concurrent commit", Charsets.UTF_8)
                otherGit.add().addFilepattern(".").call()
                otherGit.commit()
                    .setMessage("feat: concurrent collaborator commit")
                    .setAuthor("Other", "other@hasyim56.local")
                    .setCommitter("Other", "other@hasyim56.local")
                    .call()
                otherGit.push().setRemote("origin").call()
            }

        var conflictErr: GitHistoryResetException? = null
        try {
            service.confirmAndForcePushWithLease(prepared.confirmationToken, null)
        } catch (e: GitHistoryResetException) {
            conflictErr = e
        }
        assertEquals(GitHistoryResetErrorCode.REMOTE_CONFLICT, conflictErr?.errorCode)

        // Remote MUST preserve the 3 commits (original 2 + collaborator commit) untouched!
        val (remoteCount, _) = countCommitsOnRemoteBranch(fixture.bareRemoteDir, "main")
        assertEquals(3, remoteCount)
    }

    @Test
    fun cancellationBeforeForcePushRestoresLocalBranchLosslesslyAndNeverTouchesRemote() = runBlocking {
        val fixture = createBareRemoteAndLocalRepo(initialBranch = "main", commitCount = 3)
        File(fixture.localRepoDir, "WIP.txt").writeText("Keep my WIP file!", Charsets.UTF_8)

        val store = InMemoryResetConfigStore(GitHistoryResetConfig(enabled = true))
        val service = GitHistoryResetService(store, JGitCommandExecutor()) {}

        val prepared = service.prepareOrphanHistoryReset(fixture.localRepoDir, null)
        assertNotEquals(fixture.initialCommitShas.last(), prepared.newCommitSha)

        // Wrong token must reject
        var mismatchErr: GitHistoryResetException? = null
        try {
            service.confirmAndForcePushWithLease("wrong-token", null)
        } catch (e: GitHistoryResetException) {
            mismatchErr = e
        }
        assertEquals(GitHistoryResetErrorCode.CONFIRMATION_MISMATCH, mismatchErr?.errorCode)

        // Cancel restores local main branch back to old SHA & keeps WIP file intact
        val snapshotAfterCancel = service.cancelPreparedReset()
        assertEquals(GitResetStage.CANCELLED, snapshotAfterCancel.stage)
        assertNull(snapshotAfterCancel.pendingConfirmation)

        val (localCount, localSha) = countCommitsOnLocalBranch(fixture.localRepoDir, "main")
        assertEquals(3, localCount)
        assertEquals(fixture.initialCommitShas.last(), localSha)
        assertEquals("Keep my WIP file!", File(fixture.localRepoDir, "WIP.txt").readText())
    }

    @Test
    fun preventsConcurrentDoubleExecutionViaMutexAndAtomicFlag() = runBlocking {
        val fixture = createBareRemoteAndLocalRepo(initialBranch = "main", commitCount = 2)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val realExecutor = JGitCommandExecutor()

        val blockingExecutor = object : GitCommandExecutor by realExecutor {
            override fun inspectRepository(
                repoDir: File,
                targetBranch: String,
                orphanBranchName: String,
                authCredentials: GitAuthCredentials?,
                checkRemote: Boolean
            ): com.hasyim56.batchuploader.gitreset.GitRepoInspectionReport {
                entered.countDown()
                assertTrue(
                    "Timed out waiting for concurrent test release",
                    release.await(10, TimeUnit.SECONDS)
                )
                return realExecutor.inspectRepository(
                    repoDir,
                    targetBranch,
                    orphanBranchName,
                    authCredentials,
                    checkRemote
                )
            }
        }

        val store = InMemoryResetConfigStore(GitHistoryResetConfig(enabled = true))
        val service = GitHistoryResetService(store, blockingExecutor) {}

        val firstJob = async(Dispatchers.IO) {
            runCatching { service.inspectRepository(fixture.localRepoDir, null, checkRemote = false) }
        }
        assertTrue("First job did not enter inspectRepository in time", entered.await(10, TimeUnit.SECONDS))

        val secondResult = runCatching {
            service.inspectRepository(fixture.localRepoDir, null, checkRemote = false)
        }
        assertTrue(secondResult.isFailure)
        val secondErr = secondResult.exceptionOrNull() as? GitHistoryResetException
        assertEquals(GitHistoryResetErrorCode.ALREADY_RUNNING, secondErr?.errorCode)

        release.countDown()
        val firstResult = withTimeout(10_000L) { firstJob.await() }
        assertTrue(firstResult.isSuccess)
    }
}
