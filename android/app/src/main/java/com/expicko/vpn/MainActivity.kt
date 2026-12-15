package com.expicko.vpn

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var pendingVpnPayload: String? = null
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null

    private val vpnPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val payload = pendingVpnPayload
        pendingVpnPayload = null
        if (result.resultCode == Activity.RESULT_OK && payload != null) {
            launchVpnService(payload)
        } else {
            VpnStateHolder.update(
                VpnSnapshot(
                    status = "disconnected",
                    configId = null,
                    error = "VPN permission denied"
                )
            )
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = fileUploadCallback
        fileUploadCallback = null
        if (cb == null) return@registerForActivityResult
        if (result.resultCode == Activity.RESULT_OK) {
            val data = result.data
            val uris = mutableListOf<Uri>()
            val clipData = data?.clipData
            if (clipData != null) {
                for (i in 0 until clipData.itemCount) {
                    clipData.getItemAt(i).uri?.let { uris.add(it) }
                }
            } else {
                data?.data?.let { uris.add(it) }
            }
            cb.onReceiveValue(uris.toTypedArray())
        } else {
            cb.onReceiveValue(null)
        }
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        webView = WebView(this)
        setContentView(webView)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/", object : WebViewAssetLoader.PathHandler {
                override fun handle(path: String): WebResourceResponse? {
                    val clean = path.trimStart('/').ifEmpty { "index.html" }
                    val target = "www/$clean"
                    val stream = try {
                        assets.open(target)
                    } catch (_: Exception) {
                        try {
                            assets.open("www/index.html")
                        } catch (_: Exception) {
                            return null
                        }
                    }
                    val mime = when {
                        clean.endsWith(".js") || clean.endsWith(".mjs") -> "application/javascript"
                        clean.endsWith(".css") -> "text/css"
                        clean.endsWith(".html") -> "text/html"
                        clean.endsWith(".json") -> "application/json"
                        clean.endsWith(".webmanifest") -> "application/manifest+json"
                        clean.endsWith(".png") -> "image/png"
                        clean.endsWith(".jpg") || clean.endsWith(".jpeg") -> "image/jpeg"
                        clean.endsWith(".svg") -> "image/svg+xml"
                        clean.endsWith(".woff2") -> "font/woff2"
                        else -> "application/octet-stream"
                    }
                    return WebResourceResponse(mime, "UTF-8", stream)
                }
            })
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        }

        webView.addJavascriptInterface(NativeBridge(this), "ExPickoNative")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                fileChooserLauncher.launch(intent)
                return true
            }
        }

        VpnStateHolder.listener = { snapshot ->
            val escaped = JSONObject.quote(snapshot.toJson())
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.__expickoNativeEvent && window.__expickoNativeEvent($escaped);",
                    null
                )
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/index.html")
    }

    override fun onDestroy() {
        VpnStateHolder.listener = null
        super.onDestroy()
    }

    fun requestStartVpn(payloadJson: String) {
        runOnUiThread {
            val prepareIntent = VpnService.prepare(this)
            if (prepareIntent != null) {
                pendingVpnPayload = payloadJson
                vpnPermissionLauncher.launch(prepareIntent)
            } else {
                launchVpnService(payloadJson)
            }
        }
    }

    private fun launchVpnService(payloadJson: String) {
        val intent = Intent(this, ExPickoVpnService::class.java).apply {
            action = ExPickoVpnService.ACTION_START
            putExtra(ExPickoVpnService.EXTRA_PAYLOAD, payloadJson)
        }
        ContextCompat.startForegroundService(this, intent)
    }

    fun stopVpnService() {
        runOnUiThread {
            val intent = Intent(this, ExPickoVpnService::class.java).apply {
                action = ExPickoVpnService.ACTION_STOP
            }
            startService(intent)
        }
    }
}
