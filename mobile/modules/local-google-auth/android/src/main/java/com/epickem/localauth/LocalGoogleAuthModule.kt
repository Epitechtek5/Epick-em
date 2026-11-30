package com.epickem.localauth

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsService
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val AUTH_TAB_REQUEST = 5471

class LocalGoogleAuthModule : Module() {
  private var pendingResult: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("EpickemLocalGoogleAuth")

    AsyncFunction("openAsync") { startUrl: String, promise: Promise ->
      val activity = appContext.throwingActivity
      val service = Intent(CustomTabsService.ACTION_CUSTOM_TABS_CONNECTION)
      val packages = activity.packageManager.queryIntentServices(service, 0)
        .map { it.serviceInfo.packageName }
      val browser = CustomTabsClient.getPackageName(activity, packages)
      when {
        pendingResult != null -> promise.reject("ERR_AUTH_TAB_BUSY", "An authentication tab is already open.", null)
        browser == null || !CustomTabsClient.isAuthTabSupported(activity, browser) ->
          promise.resolve(mapOf("type" to "unsupported"))
        else -> {
          val intent = AuthTabIntent.Builder().build().intent.apply {
            data = Uri.parse(startUrl)
            setPackage(browser)
            putExtra(AuthTabIntent.EXTRA_REDIRECT_SCHEME, "epickem")
          }
          pendingResult = promise
          try {
            // Expo dispatches activity results to this module, as for document picking.
            activity.startActivityForResult(intent, AUTH_TAB_REQUEST)
          } catch (error: Exception) {
            pendingResult = null
            if (error !is ActivityNotFoundException) throw error
            promise.resolve(mapOf("type" to "unsupported"))
          }
        }
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, (requestCode, resultCode, data) ->
      if (requestCode != AUTH_TAB_REQUEST) return@OnActivityResult
      val promise = pendingResult ?: return@OnActivityResult
      pendingResult = null
      val url = data?.dataString
      if (resultCode == Activity.RESULT_OK && url != null) {
        promise.resolve(mapOf("type" to "success", "url" to url))
      } else {
        promise.resolve(mapOf("type" to "cancel"))
      }
    }
  }
}
