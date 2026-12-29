package me.isstiaung.codescanner

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CodeScannerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CodeScanner")

    View(CodeScannerView::class) {
      Events("onCode")
      OnViewDestroys { view: CodeScannerView -> view.close() }
    }
  }
}
