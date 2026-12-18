package ru.spbkap.schedule

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileNotFoundException

/**
 * Read-only провайдер PNG-картинок виджетов из cacheDir/widgets.
 * Позволяет рендерить виджеты в полном родном разрешении экрана без лимита Binder IPC (1 МБ) и без мыла.
 */
class WidgetImageProvider : ContentProvider() {

    private val allowedName = Regex("^w_\\d+_\\d+\\.png$")

    override fun onCreate(): Boolean = true

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? {
        val ctx = context ?: return null
        val name = uri.lastPathSegment ?: throw FileNotFoundException("Missing name")
        if (!allowedName.matches(name)) throw SecurityException("Invalid widget file")
        val file = File(File(ctx.cacheDir, "widgets"), name)
        if (!file.exists()) throw FileNotFoundException("Not found: $name")
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun getType(uri: Uri): String = "image/png"
    override fun query(uri: Uri, p: Array<out String>?, s: String?, sa: Array<out String>?, so: String?): Cursor? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, s: String?, sa: Array<out String>?): Int = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, sa: Array<out String>?): Int = 0
}
