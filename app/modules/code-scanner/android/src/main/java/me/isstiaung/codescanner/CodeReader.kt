package me.isstiaung.codescanner

import androidx.camera.core.ImageProxy
import com.google.zxing.BarcodeFormat
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.MultiFormatReader
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer

/** Finds a QR code in one camera picture. A code of light on dark, as some terminals show it, counts. */
class CodeReader {
  private val zxing = MultiFormatReader().apply {
    setHints(
      mapOf(
        DecodeHintType.POSSIBLE_FORMATS to listOf(BarcodeFormat.QR_CODE),
        DecodeHintType.TRY_HARDER to true,
        DecodeHintType.ALSO_INVERTED to true,
      ),
    )
  }
  private var grey = ByteArray(0)

  fun read(frame: ImageProxy): String? {
    // The first plane is the brightness of every pixel, which is all a code needs. The end of the
    // last row may be missing.
    val plane = frame.planes[0]
    val wide = plane.rowStride
    val needed = wide * frame.height
    if (grey.size != needed) grey = ByteArray(needed)
    plane.buffer.rewind()
    plane.buffer.get(grey, 0, minOf(needed, plane.buffer.remaining()))
    val source = PlanarYUVLuminanceSource(grey, wide, frame.height, 0, 0, frame.width, frame.height, false)
    return try {
      zxing.decodeWithState(BinaryBitmap(HybridBinarizer(source))).text
    } catch (_: ReaderException) {
      null
    } finally {
      zxing.reset()
    }
  }
}
