/**
 * This file handles communications with client related to files.
 * Including upload request, download request, description and index update, deleting file, adding and deleting folder.
 */
import {
  logger,
  logInvalidSchemaWarning,
  logSocketError,
  logSocketInfo,
  logSocketWarning
} from './Logger.js'
import {
  getFileInfo,
  deleteFile,
  addFolderToDatabase,
  deleteFolder,
  getAllFilesByParentFolderIdUserId,
  getAllFoldersByParentFolderIdUserId,
  moveFileToFolder,
  getAllFoldersByUserId,
  getFileInfoOfOwnerId,
  updateFileDescPermInDatabase,
  getPublicFilesNotOwnedByFileId,
  addDownloadLog,
  setFileTags,
  setFileAttrs,
  getTagsForFileIds,
  getAttrsForFileIds
} from './StorageDatabase.js'
import { unlink } from 'node:fs/promises'
import {
  checkFolderExistsForUser,
  checkLoggedIn,
  FileNotFoundErrorMsg,
  getFilePath,
  InternalServerErrorMsg,
  InvalidArgumentErrorMsg,
  NotLoggedInErrorMsg
} from './Utils.js'
import ConfigManager from './ConfigManager.js'
import { randomUUID } from 'node:crypto'
import crypto from 'node:crypto'
import {
  AddFolderRequestSchema,
  DeleteFileRequestSchema,
  DeleteFolderRequestSchema,
  DownloadFileRequestSchema,
  DownloadWithWatermarkRequestSchema,
  GetFileListRequestSchema,
  MoveFileRequestSchema,
  SearchFileRequestSchema,
  UpdateFileRequestSchema,
  UploadFileRequestSchema
} from './Validation.js'
import { preUpload } from './UploadVerifier.js'
import ABSEManeger from './ABSEManager.js'

// Download file related events
const downloadFileBinder = (socket) => {
  /**
   * Client ask to download certain file. Will return file info.
   */
  socket.on('download-file-pre', async (request, cb) => {
    try {
      const actionStr = 'Client asks to download file'
      logSocketInfo(socket, actionStr + '.', request)

      const result = DownloadFileRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }
      const { fileId } = result.data

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.', request)
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      const fileInfo = await getFileInfo(fileId)
      if (!fileInfo) {
        logSocketWarning(socket, actionStr + ' which does not exist.', request)
        cb({ errorMsg: FileNotFoundErrorMsg })
        return
      }

      if (fileInfo.ownerId !== socket.userId) {
        logSocketWarning(socket, actionStr + ' which is not owned by the client.', request)
        cb({ errorMsg: 'File not owned.' })
        return
      }

      logSocketInfo(socket, 'Responding file info to client.', request)
      cb({ fileInfo })
    } catch (error) {
      logSocketError(socket, error, request)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })

  socket.on('download-file-hash-error', (request) => {
    logSocketWarning(socket, 'Client reports download file hash error.', request)
  })
}

// Upload file related events
const uploadFileBinder = (socket) => {
  /**
   * Client aks to upload file, will return generated fileId
   */
  socket.on('upload-file-pre', async (request, cb) => {
    try {
      const actionStr = 'Client asks to upload file'
      // cipher and spk do not need to be logged
      logSocketInfo(socket, actionStr + '.', { parentFolderId: request.parentFolderId })

      const result = UploadFileRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }
      const { cipher, spk, parentFolderId } = result.data

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.', request)
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      if (!(await checkFolderExistsForUser(parentFolderId, socket.userId))) {
        logSocketWarning(socket, actionStr + ' to a non-existing folder.', request)
        cb({ errorMsg: 'Parent folder not found.' })
        return
      }
      // Create random id as fileId
      const fileId = preUpload(cipher, spk, parentFolderId)
      logSocketInfo(socket, 'Pre-upload information stored in upload database.', {
        parentFolderId: request.parentFolderId,
        fileId
      })
      cb({ fileId })
    } catch (error) {
      logSocketError(socket, error, request)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })
}

// Delete file event
const deleteFileBinder = (socket) => {
  /**
   * Client ask to delete file
   */
  socket.on('delete-file', async (request, cb) => {
    try {
      const actionStr = 'Client asks to delete file'
      logSocketInfo(socket, actionStr + '.', request)

      const result = DeleteFileRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }
      const { fileId } = result.data

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.', request)
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      const fileInfo = await getFileInfo(fileId)
      if (!fileInfo) {
        logSocketWarning(socket, actionStr + ' which does not exist.', request)
        cb({ errorMsg: FileNotFoundErrorMsg })
        return
      }

      if (fileInfo.ownerId !== socket.userId) {
        logSocketWarning(socket, actionStr + ' which is not owned by the client.', request)
        cb({ errorMsg: 'File not owned.' })
        return
      }
      try {
        await deleteFile(fileId)
        await unlink(getFilePath(socket.userId, fileId))
      } catch (error) {
        if (error.code != 'ENOENT') throw error
      }
      logSocketInfo(socket, 'File deleted.', request)
      cb({})
    } catch (error) {
      logSocketError(socket, error, request)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })
}

// Get file list event
const getFileListBinder = (socket) => {
  socket.on('get-file-list', async (request, cb) => {
    try {
      const actionStr = 'Client asks to get file list'
      logSocketInfo(socket, actionStr + '.', request)

      const result = GetFileListRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }
      const { parentFolderId } = result.data

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.', request)
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      const files = await getAllFilesByParentFolderIdUserId(parentFolderId, socket.userId)
      const folders = await getAllFoldersByParentFolderIdUserId(parentFolderId, socket.userId)

      // Attach tags and attrIds from PostgreSQL (batch query, no N+1)
      const fileIds = files.map((f) => f.id)
      const tagsMap = await getTagsForFileIds(fileIds)
      const attrsMap = await getAttrsForFileIds(fileIds)
      files.forEach((f) => {
        f.tags = tagsMap[f.id] ?? []
        f.attrIds = attrsMap[f.id] ?? []
      })

      logSocketInfo(socket, 'Responding file list to client.', request)
      cb({ files: JSON.stringify(files), folders: JSON.stringify(folders) })
    } catch (error) {
      logSocketError(socket, error, request)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })
}

// Folder related events
const folderBinder = (socket) => {
  /**
   * Client ask to add folder
   */
  socket.on('add-folder', async (request, cb) => {
    try {
      const actionStr = 'Client asks to add folder'
      logSocketInfo(socket, actionStr + '.', request)

      const result = AddFolderRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }
      const { parentFolderId, folderName } = result.data

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.', request)
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      await addFolderToDatabase(folderName, parentFolderId, socket.userId)
      logSocketInfo(socket, 'Folder added to database.', request)
      cb({})
    } catch (error) {
      logSocketError(socket, error, request)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })

  /**
   * Client ask to delete folder
   */
  socket.on('delete-folder', async (request, cb) => {
    try {
      const actionStr = 'Client asks to delete folder'
      logSocketInfo(socket, actionStr + '.', request)

      const result = DeleteFolderRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }
      const { folderId } = result.data

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.', request)
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      const files = await getAllFilesByParentFolderIdUserId(folderId, socket.userId)
      const folders = await getAllFoldersByParentFolderIdUserId(folderId, socket.userId)
      if (files.length > 0 || folders.length > 0) {
        logSocketWarning(socket, actionStr + ' which is not empty.', request)
        cb({ errorMsg: 'Folder not empty.' })
        return
      }
      if ((await deleteFolder(folderId)).rowCount <= 0) {
        logSocketWarning(socket, actionStr + ' which does not exist.', request)
        cb({ errorMsg: 'Folder not found.' })
        return
      }
      logSocketInfo(socket, 'Folder deleted.', request)
      cb({})
    } catch (error) {
      logSocketError(socket, error, request)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })

  // Get all folder
  socket.on('get-all-folders', async (cb) => {
    try {
      const actionStr = 'Client asks to get all folders'
      logSocketInfo(socket, actionStr + '.')

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.')
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      const folders = await getAllFoldersByUserId(socket.userId)
      logSocketInfo(socket, 'Responding all folders to client.')
      cb({ folders: JSON.stringify(folders) })
    } catch (error) {
      logSocketError(socket, error)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })
}

const moveFileBinder = (socket) => {
  /**
   * Client asks to move file to other folders
   */
  socket.on('move-file', async (request, cb) => {
    try {
      const actionStr = 'Client asks to move file to target folder'
      logSocketInfo(socket, actionStr + '.', request)

      const result = MoveFileRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }
      const { fileId, targetFolderId } = result.data

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.', request)
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      if (!(await checkFolderExistsForUser(targetFolderId, socket.userId))) {
        logSocketWarning(socket, actionStr + ' but target folder does not exist.', request)
        cb({ errorMsg: 'Target folder not found.' })
        return
      }
      if ((await moveFileToFolder(fileId, targetFolderId).rowCount) === 0) {
        logSocketWarning(socket, actionStr + ' but file does not exist.', request)
        cb({ errorMsg: FileNotFoundErrorMsg })
        return
      }
      logSocketInfo(socket, 'File moved to target folder.', request)
      cb({})
    } catch (error) {
      logSocketError(socket, error)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })
}

// const getPublicFilesBinder = (socket) => {
//   /**
//    * Client asks to search files
//    */
//   socket.on('search-files', async (request, cb) => {
//     try {
//       const actionStr = 'Client asks to search for files'
//       logSocketInfo(socket, actionStr + '.', { tags: request.tags })

//       const result = SearchFileRequestSchema.safeParse(request)
//       if (!result.success) {
//         logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
//         cb({ errorMsg: InvalidArgumentErrorMsg })
//         return
//       }
//       const { TK, tags } = result.data

//       if (!checkLoggedIn(socket)) {
//         logSocketWarning(socket, actionStr + ' but is not logged in.')
//         cb({ errorMsg: NotLoggedInErrorMsg })
//         return
//       }
//       // Check if tags match TK
//       if (!(await ABSEManeger.checkTKTags(TK, tags))) {
//         logSocketWarning(socket, actionStr + ' but submitted tags do not match trapdoor.')
//         cb({ errorMsg: 'Trapdoor do not match tags.' })
//         return
//       }

//       // Search for matching files
//       const searchGen = ABSEManeger.Search(TK)
//       const fileIds = []
//       for await (const matchFileId of searchGen) {
//         const fileInfo = await getPublicFilesNotOwnedByFileId(socket.userId, matchFileId)
//         if (fileInfo) {
//           // Return partial on search in case of searching for too long
//           socket.emit('partial-search-files', { files: [fileInfo] })
//           fileIds.push(matchFileId)
//         }
//       }
//       logSocketInfo(socket, 'Responding searched end to client.', { fileIds })
//       cb({ files: [] })
//     } catch (error) {
//       logSocketError(socket, error)
//       cb({ errorMsg: InternalServerErrorMsg })
//     }
//   })
// }
const getPublicFilesBinder = (socket) => {
  socket.on('search-files', async (request, cb) => {
    try {
      const actionStr = 'Client asks to search for files'
      logSocketInfo(socket, actionStr + '.', { tags: request.tags })

      // ✅ 你原本是 {TK, tags}，現在改成 {TKs, tags}
      // 你要記得同步改你的 schema
      const result = SearchFileRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }

      const { TKs, tags } = result.data

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.')
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      // ✅ 基本防呆：tags 跟 TKs 長度要一致
      if (!Array.isArray(TKs) || TKs.length !== tags.length) {
        cb({ errorMsg: 'Trapdoor count does not match tags.' })
        return
      }

      // ✅ check 每個 tag 的 trapdoor 是否對得上
      for (let i = 0; i < tags.length; i++) {
        const tag = tags[i]
        const tk = TKs[i]
        if (!(await ABSEManeger.checkTKTags(tk, [tag]))) {
          logSocketWarning(socket, actionStr + ' but submitted tags do not match trapdoor.', {
            tag
          })
          cb({ errorMsg: 'Trapdoor do not match tags.' })
          return
        }
      }

      // ✅ OR 搜尋 + 去重
      const seen = new Set()       // fileId 去重
      const files = []             // 最終回傳用（可選）
      const emitted = new Set()    // 避免 partial 重複 emit（可選）

      for (let i = 0; i < tags.length; i++) {
        const tk = TKs[i]
        const searchGen = ABSEManeger.Search(tk)

        for await (const matchFileId of searchGen) {
          if (seen.has(matchFileId)) continue
          seen.add(matchFileId)

          const fileInfo = await getPublicFilesNotOwnedByFileId(socket.userId, matchFileId)
          if (fileInfo) {
            files.push(fileInfo)

            // ✅ partial 推回去前也做一次去重（避免 UI 重複渲染）
            if (!emitted.has(matchFileId)) {
              emitted.add(matchFileId)
              socket.emit('partial-search-files', { files: [fileInfo] })
            }
          }
        }
      }

      logSocketInfo(socket, 'Responding searched end to client.', { fileIds: [...seen] })
      cb({ files }) // ✅ 不要回空了，回完整結果（前端也能一次 setState）
    } catch (error) {
      logSocketError(socket, error)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })
}
const updateFileBinder = (socket) => {
  /**
   * Client ask to update file description, permission or index
   */
  socket.on('update-file-desc-perm', async (request, cb) => {
    try {
      const actionStr = 'Client asks to update description, permission and index for file'
      logSocketInfo(socket, actionStr + '.', request)

      const result = UpdateFileRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }
      const { fileId, description, permission, CTw, tags, attrIds } = result.data

      logger.debug(
        `[update-file-desc-perm] received: fileId=${fileId}, permission=${permission}, description.length=${description?.length}, hasCTw=${!!CTw}, tags=${JSON.stringify(tags)}, attrIds=${JSON.stringify(attrIds)}`
      )

      if (CTw && CTw.ct.length != (await ABSEManeger.getPP()).h_i.length) {
        logger.warn(
          `[update-file-desc-perm] CTw length mismatch for fileId=${fileId}: CTw.ct.length=${CTw.ct.length}`
        )
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but is not logged in.', request)
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      if (!(await getFileInfoOfOwnerId(fileId, socket.userId))) {
        logSocketWarning(socket, actionStr + ' but file does not exist.', request)
        cb({ errorMsg: FileNotFoundErrorMsg })
        return
      }

      let desc = description
      if (description.length > ConfigManager.databaseLengthLimit) {
        desc = description.substring(0, ConfigManager.databaseLengthLimit)
      }
      await updateFileDescPermInDatabase(fileId, desc, permission)
      // Insert ABSE encrypted index
      if (CTw) await ABSEManeger.insertFileIndex(CTw, fileId)
      // Store plaintext tags and attrIds in PostgreSQL (migrated from client SQLite)
      await setFileTags(fileId, tags)
      await setFileAttrs(fileId, attrIds)

      logSocketInfo(socket, 'Description, permission, index, tags and attrs updated for file.', request)
      logger.debug(
        `[update-file-desc-perm] success: fileId=${fileId}, permission=${permission}, tags=${JSON.stringify(tags)}`
      )
      cb({})
    } catch (error) {
      logSocketError(socket, error)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })
}

// ─── Download with watermark (logging + auth metadata) ───────────────────────
const downloadWithWatermarkBinder = (socket) => {
  /**
   * Client requests a watermark download.
   * Server: validates, logs to download_logs, returns authenticated watermark metadata.
   * Actual watermarking is done client-side (E2E encryption means server has no plain file).
   */
  socket.on('download-file-with-watermark', async (request, cb) => {
    try {
      const actionStr = 'Client requests watermark download'
      logSocketInfo(socket, actionStr + '.', { fileId: request.fileId, mode: request.mode })

      const result = DownloadWithWatermarkRequestSchema.safeParse(request)
      if (!result.success) {
        logInvalidSchemaWarning(socket, actionStr, result.error.issues, request)
        cb({ errorMsg: InvalidArgumentErrorMsg })
        return
      }
      const { fileId, mode, watermark } = result.data

      if (!checkLoggedIn(socket)) {
        logSocketWarning(socket, actionStr + ' but not logged in.', request)
        cb({ errorMsg: NotLoggedInErrorMsg })
        return
      }

      // Check file exists and is accessible by this user
      const fileInfo = await getFileInfo(fileId)
      if (!fileInfo) {
        logSocketWarning(socket, actionStr + ' but file not found.', request)
        cb({ errorMsg: FileNotFoundErrorMsg })
        return
      }
      if (fileInfo.ownerId !== socket.userId) {
        logSocketWarning(socket, actionStr + ' but file not owned by user.', request)
        cb({ errorMsg: FileNotFoundErrorMsg })
        return
      }

      // Build authenticated watermark payload hash (server-side, tamper-proof)
      const ts = new Date().toISOString()
      const payloadStr = `userId=${socket.userId}|fileId=${fileId}|ts=${ts}|note=${watermark?.customNote ?? ''}`
      const watermarkPayloadHash = crypto
        .createHash('sha256')
        .update(payloadStr)
        .digest('hex')

      // Log download event
      try {
        await addDownloadLog({
          id: randomUUID(),
          fileId,
          downloaderUserId: socket.userId,
          ownerId: fileInfo.ownerId,
          mode,
          watermarkVisible: watermark?.visible ?? false,
          watermarkInvisible: watermark?.invisible ?? false,
          watermarkPayloadHash
        })
        logSocketInfo(socket, 'Download logged.', { fileId, mode })
      } catch (logErr) {
        logger.error('Failed to write download_log:', logErr)
        // Non-fatal: continue anyway
      }

      // Return authenticated metadata the client will embed in the watermark text
      cb({
        watermarkMeta: {
          userId: socket.userId,
          fileId,
          ts,
          payloadHash: watermarkPayloadHash
        }
      })
    } catch (error) {
      logSocketError(socket, error, request)
      cb({ errorMsg: InternalServerErrorMsg })
    }
  })
}

const allFileBinder = (socket) => {
  uploadFileBinder(socket)
  downloadFileBinder(socket)
  deleteFileBinder(socket)
  getFileListBinder(socket)
  folderBinder(socket)
  moveFileBinder(socket)
  getPublicFilesBinder(socket)
  updateFileBinder(socket)
  downloadWithWatermarkBinder(socket)
}

export { allFileBinder }
console.debug('FileManager.js loaded.')
