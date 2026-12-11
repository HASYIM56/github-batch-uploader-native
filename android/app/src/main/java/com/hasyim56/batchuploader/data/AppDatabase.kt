package com.hasyim56.batchuploader.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase

@Database(
    entities = [UploadTaskEntity::class, UploadFileEntity::class],
    version = 3,
    exportSchema = true
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun uploadDao(): UploadDao

    companion object {
        @Volatile
        private var INSTANCE: AppDatabase? = null

        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    "ALTER TABLE upload_tasks ADD COLUMN transportMode TEXT NOT NULL DEFAULT 'streaming_rest'"
                )
                db.execSQL(
                    "ALTER TABLE upload_tasks ADD COLUMN remoteVerified INTEGER NOT NULL DEFAULT 0"
                )
                db.execSQL(
                    "ALTER TABLE upload_tasks ADD COLUMN pendingCommitSha TEXT"
                )
                db.execSQL(
                    "ALTER TABLE upload_tasks ADD COLUMN averageSpeedBps INTEGER NOT NULL DEFAULT 0"
                )
                db.execSQL(
                    "ALTER TABLE upload_tasks ADD COLUMN errorCode TEXT"
                )

                db.execSQL(
                    "ALTER TABLE upload_files ADD COLUMN stagingPath TEXT"
                )
                db.execSQL(
                    "ALTER TABLE upload_files ADD COLUMN checksumSha256 TEXT"
                )
                db.execSQL(
                    "ALTER TABLE upload_files ADD COLUMN gitBlobSha TEXT"
                )
                db.execSQL(
                    "ALTER TABLE upload_files ADD COLUMN bytesUploaded INTEGER NOT NULL DEFAULT 0"
                )
                db.execSQL(
                    "ALTER TABLE upload_files ADD COLUMN stage TEXT NOT NULL DEFAULT 'QUEUED'"
                )
                db.execSQL(
                    "ALTER TABLE upload_files ADD COLUMN errorCode TEXT"
                )
            }
        }

        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL(
                    "ALTER TABLE upload_tasks ADD COLUMN sourceTreeUri TEXT"
                )
                db.execSQL(
                    "ALTER TABLE upload_files ADD COLUMN sourceFileId TEXT NOT NULL DEFAULT ''"
                )
                db.execSQL(
                    "ALTER TABLE upload_files ADD COLUMN hasPersistablePermission INTEGER NOT NULL DEFAULT 0"
                )
                db.execSQL(
                    "UPDATE upload_files SET sourceFileId = id WHERE sourceFileId = ''"
                )
            }
        }

        fun getInstance(context: Context): AppDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    AppDatabase::class.java,
                    "github_batch_uploader.db"
                )
                    .addMigrations(MIGRATION_1_2, MIGRATION_2_3)
                    .fallbackToDestructiveMigrationOnDowngrade(true)
                    .build()
                    .also { INSTANCE = it }
            }
        }
    }
}
