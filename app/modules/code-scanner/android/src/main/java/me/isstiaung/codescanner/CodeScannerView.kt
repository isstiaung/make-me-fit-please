package me.isstiaung.codescanner

import android.content.Context
import android.util.Log
import android.util.Size
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.util.concurrent.Executors

/** The back camera's picture. Every QR code in it is read on the phone and passed on as text. */
class CodeScannerView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val onCode by EventDispatcher<Map<String, String>>()
  private val work = Executors.newSingleThreadExecutor()
  private var stop: (() -> Unit)? = null

  // A TextureView shows nothing until the first picture. The default would show the page behind.
  private val picture = PreviewView(context).apply {
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
  }

  init {
    addView(picture)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val starting = ProcessCameraProvider.getInstance(context)
    starting.addListener({
      // It takes a moment, and the screen may have been closed by then.
      if (isAttachedToWindow && stop == null) {
        try {
          start(starting.get())
        } catch (e: Exception) {
          Log.w("CodeScanner", "The camera did not start", e)
        }
      }
    }, ContextCompat.getMainExecutor(context))
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    stop?.invoke()
    stop = null
  }

  fun close() {
    stop?.invoke()
    stop = null
    work.shutdown()
  }

  private fun start(camera: ProcessCameraProvider) {
    val owner = appContext.currentActivity as? LifecycleOwner ?: return
    val preview = Preview.Builder().build().apply { surfaceProvider = picture.surfaceProvider }
    // Enough detail for a code that fills a third of the picture, and quick to read.
    val size = ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER)
    val frames = ImageAnalysis.Builder()
      .setResolutionSelector(ResolutionSelector.Builder().setResolutionStrategy(size).build())
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .build()
    val reader = CodeReader()
    frames.setAnalyzer(work) { frame ->
      val text = frame.use { reader.read(it) }
      if (text != null) post { if (stop != null) onCode(mapOf("text" to text)) }
    }
    camera.bindToLifecycle(owner, CameraSelector.DEFAULT_BACK_CAMERA, preview, frames)
    stop = {
      frames.clearAnalyzer()
      camera.unbind(preview, frames)
    }
  }
}
