package com.expicko.vpn

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private val activityScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private var pendingVpnPayload: String? = null
    private var pendingExportContent: String? = null
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var safeTopDp = 0f
    private var safeBottomDp = 0f
    @Volatile
    private var isUiForeground = false
    @Volatile
    private var pendingAppIconId: String? = null
    @Volatile
    private var cachedVpnStateJson: String = "{}"
    private var vpnStateReceiver: BroadcastReceiver? = null

    companion object {
        private const val ICON_PREFS_NAME = "expicko_ui_prefs"
        private const val ICON_PREFS_KEY = "selected_app_icon"
        private val ICON_ALIASES = linkedMapOf(
            "original" to "com.expicko.vpn.LauncherOriginal",
            "classic" to "com.expicko.vpn.LauncherClassic",
            "obsidian_violet" to "com.expicko.vpn.LauncherObsidianViolet",
            "electric_indigo" to "com.expicko.vpn.LauncherElectricIndigo",
            "deep_ocean" to "com.expicko.vpn.LauncherDeepOcean",
            "arctic" to "com.expicko.vpn.LauncherArctic",
            "royal_amethyst" to "com.expicko.vpn.LauncherRoyalAmethyst",
            "forest" to "com.expicko.vpn.LauncherForest",
            "emerald_bright" to "com.expicko.vpn.LauncherEmeraldBright",
            "sunset" to "com.expicko.vpn.LauncherSunset",
            "rose_quartz" to "com.expicko.vpn.LauncherRoseQuartz",
            "amber_gold" to "com.expicko.vpn.LauncherAmberGold",
            "monochrome" to "com.expicko.vpn.LauncherMonochrome"
        )
    }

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
                    error = "VPN permission denied",
                    errorTimestamp = System.currentTimeMillis()
                )
            )
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        try {
            webView.onResume()
            webView.resumeTimers()
        } catch (_: Throwable) {
        }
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

    private val exportFileLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val content = pendingExportContent
        pendingExportContent = null
        val uri = result.data?.data
        if (result.resultCode == Activity.RESULT_OK && uri != null && content != null) {
            activityScope.launch {
                try {
                    contentResolver.openOutputStream(uri)?.use { out ->
                        out.write(content.toByteArray(Charsets.UTF_8))
                    }
                } catch (_: Throwable) {
                }
            }
        }
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Fullscreen edge-to-edge layout across notches & gesture navigation bars
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }

        rootContainer = FrameLayout(this)
        webView = WebView(this)
        rootContainer.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        setContentView(rootContainer)

        val density = resources.displayMetrics.density.coerceAtLeast(1f)
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            // Shrink container by IME height so WebView & edit/input modals stay cleanly above the soft keyboard
            if (view.paddingBottom != imeBottom) {
                view.setPadding(0, 0, 0, imeBottom)
            }
            safeTopDp = sysBars.top / density
            safeBottomDp = if (imeBottom > 0) 0f else (sysBars.bottom / density)
            pushSafeAreaToWebView()
            insets
        }

        configureWebView(webView)

        cachedVpnStateJson = VpnStateHolder.readFallbackSnapshotJson(this)
        val stateReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action != ExPickoVpnService.ACTION_VPN_STATE) return
                val raw = intent.getStringExtra(ExPickoVpnService.EXTRA_SNAPSHOT) ?: return
                cachedVpnStateJson = raw
                if (isUiForeground) {
                    val escaped = JSONObject.quote(raw)
                    safeEvalJs("window.__expickoNativeEvent && window.__expickoNativeEvent($escaped);")
                }
            }
        }
        vpnStateReceiver = stateReceiver
        try {
            ContextCompat.registerReceiver(
                this,
                stateReceiver,
                IntentFilter(ExPickoVpnService.ACTION_VPN_STATE),
                ContextCompat.RECEIVER_NOT_EXPORTED
            )
        } catch (_: Throwable) {
        }

        VpnStateHolder.listener = { snapshot ->
            val raw = snapshot.toJson()
            cachedVpnStateJson = raw
            if (isUiForeground) {
                val escaped = JSONObject.quote(raw)
                safeEvalJs("window.__expickoNativeEvent && window.__expickoNativeEvent($escaped);")
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                try {
                    webView.evaluateJavascript("window.__expickoHandleBack ? window.__expickoHandleBack() : false") { result ->
                        if (result == "true") return@evaluateJavascript
                        if (webView.canGoBack()) {
                            webView.goBack()
                        } else {
                            moveTaskToBack(true)
                        }
                    }
                } catch (_: Throwable) {
                    moveTaskToBack(true)
                }
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/index.html")
    }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/", object : WebViewAssetLoader.PathHandler {
                override fun handle(path: String): WebResourceResponse? {
                    val clean = path.trimStart('/').ifEmpty { "index.html" }
                    val target = "www/$clean"
                    val stream = try {
                        assets.open(target)
                    } catch (_: Exception) {
                        if (!clean.contains('.')) {
                            try {
                                assets.open("www/index.html")
                            } catch (_: Exception) {
                                return null
                            }
                        } else {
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
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(wv: WebView) {
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            cacheMode = WebSettings.LOAD_DEFAULT
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        }

        wv.addJavascriptInterface(NativeBridge(this), "ExPickoNative")

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pushSafeAreaToWebView()
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest
            ): Boolean {
                val urlStr = request.url?.toString() ?: return false
                if (urlStr.startsWith("https://appassets.androidplatform.net/")) {
                    return false
                }
                if (urlStr.startsWith("https://") || urlStr.startsWith("http://") || urlStr.startsWith("tg://")) {
                    openExternalUrl(urlStr)
                    return true
                }
                return false
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                if (isDestroyed || isFinishing) return true
                runOnUiThread {
                    if (isDestroyed || isFinishing) return@runOnUiThread
                    try {
                        rootContainer.removeAllViews()
                        try {
                            (view ?: webView).destroy()
                        } catch (_: Throwable) {
                        }
                        val fresh = WebView(this@MainActivity)
                        webView = fresh
                        rootContainer.addView(
                            fresh,
                            FrameLayout.LayoutParams(
                                FrameLayout.LayoutParams.MATCH_PARENT,
                                FrameLayout.LayoutParams.MATCH_PARENT
                            )
                        )
                        configureWebView(fresh)
                        fresh.loadUrl("https://appassets.androidplatform.net/index.html")
                    } catch (_: Throwable) {
                    }
                }
                return true
            }
        }

        wv.webChromeClient = object : WebChromeClient() {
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
                return try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Throwable) {
                    fileUploadCallback?.onReceiveValue(null)
                    fileUploadCallback = null
                    false
                }
            }
        }
    }

    private fun safeEvalJs(script: String) {
        if (isDestroyed || isFinishing) return
        runOnUiThread {
            if (isDestroyed || isFinishing) return@runOnUiThread
            try {
                webView.evaluateJavascript(script, null)
            } catch (_: Throwable) {
            }
        }
    }

    private fun pushSafeAreaToWebView() {
        val topPx = safeTopDp.toInt()
        val bottomPx = safeBottomDp.toInt()
        safeEvalJs(
            "document.documentElement.style.setProperty('--safe-top','${topPx}px');document.documentElement.style.setProperty('--safe-bottom','${bottomPx}px');"
        )
    }

    private fun sendUiSyncBroadcast(visible: Boolean, requestState: Boolean) {
        try {
            val intent = Intent(ExPickoVpnService.ACTION_UI_SYNC)
                .setPackage(packageName)
                .putExtra(ExPickoVpnService.EXTRA_UI_VISIBLE, visible)
                .putExtra(ExPickoVpnService.EXTRA_REQUEST_STATE, requestState)
            sendBroadcast(intent)
        } catch (_: Throwable) {
        }
    }

    fun getCurrentVpnStateJson(): String {
        val raw = cachedVpnStateJson
        if (raw.isBlank() || raw == "{}") {
            return VpnStateHolder.readFallbackSnapshotJson(this)
        }
        return raw
    }

    override fun onStart() {
        super.onStart()
        isUiForeground = true
        VpnStateHolder.uiVisible = true
        try {
            webView.onResume()
            webView.resumeTimers()
        } catch (_: Throwable) {
        }
        sendUiSyncBroadcast(visible = true, requestState = true)
        val escaped = JSONObject.quote(getCurrentVpnStateJson())
        safeEvalJs("window.__expickoNativeEvent && window.__expickoNativeEvent($escaped);")
    }

    override fun onStop() {
        isUiForeground = false
        VpnStateHolder.uiVisible = false
        sendUiSyncBroadcast(visible = false, requestState = false)
        try {
            webView.onPause()
            webView.pauseTimers()
        } catch (_: Throwable) {
        }
        applyPendingAppIconChange()
        super.onStop()
    }

    override fun onDestroy() {
        isUiForeground = false
        VpnStateHolder.uiVisible = false
        sendUiSyncBroadcast(visible = false, requestState = false)
        vpnStateReceiver?.let {
            try { unregisterReceiver(it) } catch (_: Throwable) {}
            vpnStateReceiver = null
        }
        if (!isChangingConfigurations) {
            AppLaunchState.markColdLaunch()
        }
        VpnStateHolder.listener = null
        activityScope.cancel()
        try {
            webView.destroy()
        } catch (_: Throwable) {
        }
        super.onDestroy()
    }

    fun openExternalUrl(rawUrl: String) {
        val clean = rawUrl.trim()
        if (!clean.startsWith("https://") && !clean.startsWith("http://") && !clean.startsWith("tg://")) {
            return
        }
        runOnUiThread {
            try {
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(clean)).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
            } catch (_: Throwable) {
            }
        }
    }

    fun getActiveAppIconId(): String {
        val saved = getSharedPreferences(ICON_PREFS_NAME, Context.MODE_PRIVATE)
            .getString(ICON_PREFS_KEY, null)
        if (saved != null && ICON_ALIASES.containsKey(saved)) return saved
        val pm = packageManager
        for ((id, cls) in ICON_ALIASES) {
            val state = pm.getComponentEnabledSetting(ComponentName(packageName, cls))
            if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
                return id
            }
        }
        return "original"
    }

    fun requestChangeAppIcon(iconId: String): Boolean {
        if (!ICON_ALIASES.containsKey(iconId)) return false
        getSharedPreferences(ICON_PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(ICON_PREFS_KEY, iconId)
            .apply()
        pendingAppIconId = iconId
        return true
    }

    private fun applyPendingAppIconChange() {
        val targetId = pendingAppIconId ?: return
        val targetCls = ICON_ALIASES[targetId] ?: return
        pendingAppIconId = null

        try {
            val pm = packageManager
            val targetComp = ComponentName(packageName, targetCls)
            val targetState = pm.getComponentEnabledSetting(targetComp)
            val isTargetAlreadyActive =
                targetState == PackageManager.COMPONENT_ENABLED_STATE_ENABLED ||
                    (targetId == "original" && targetState == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT)

            if (!isTargetAlreadyActive) {
                pm.setComponentEnabledSetting(
                    targetComp,
                    PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                    PackageManager.DONT_KILL_APP
                )
            }

            for ((id, cls) in ICON_ALIASES) {
                if (id == targetId) continue
                val comp = ComponentName(packageName, cls)
                val st = pm.getComponentEnabledSetting(comp)
                val needsDisable =
                    st == PackageManager.COMPONENT_ENABLED_STATE_ENABLED ||
                        (id == "original" && st == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT)
                if (needsDisable) {
                    pm.setComponentEnabledSetting(
                        comp,
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP
                    )
                }
            }
        } catch (_: Throwable) {
        }
    }

    fun runAsyncBridgeTask(reqId: String, block: () -> String) {
        activityScope.launch {
            val resultJson = try {
                block()
            } catch (_: Throwable) {
                "{}"
            }
            val escapedId = JSONObject.quote(reqId)
            val escapedPayload = JSONObject.quote(resultJson)
            safeEvalJs("window.__expickoNativeCallback && window.__expickoNativeCallback($escapedId, $escapedPayload);")
        }
    }

    fun readSystemClipboard(): String {
        return try {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val clip = cm.primaryClip
            if (clip != null && clip.itemCount > 0) {
                clip.getItemAt(0).coerceToText(this)?.toString() ?: ""
            } else {
                ""
            }
        } catch (_: Throwable) {
            ""
        }
    }

    fun writeSystemClipboard(text: String): Boolean {
        return try {
            val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            cm.setPrimaryClip(ClipData.newPlainText("ExPickoVPN", text))
            true
        } catch (_: Throwable) {
            false
        }
    }

    fun requestExportFile(fileName: String, content: String) {
        runOnUiThread {
            try {
                pendingExportContent = content
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_TITLE, fileName)
                }
                exportFileLauncher.launch(intent)
            } catch (_: Throwable) {
            }
        }
    }

    fun requestStartVpn(payloadJson: String) {
        runOnUiThread {
            try {
                val configId = try {
                    JSONObject(payloadJson).optString("configId").ifBlank { null }
                } catch (_: Throwable) {
                    null
                }
                VpnStateHolder.update(VpnSnapshot(status = "connecting", configId = configId))

                val prepareIntent = VpnService.prepare(this)
                if (prepareIntent != null) {
                    pendingVpnPayload = payloadJson
                    vpnPermissionLauncher.launch(prepareIntent)
                } else {
                    launchVpnService(payloadJson)
                }
            } catch (t: Throwable) {
                VpnStateHolder.update(
                    VpnSnapshot(
                        status = "disconnected",
                        configId = null,
                        error = t.message ?: "Failed to start VPN",
                        errorTimestamp = System.currentTimeMillis()
                    )
                )
            }
        }
    }

    private fun launchVpnService(payloadJson: String) {
        try {
            val intent = Intent(this, ExPickoVpnService::class.java).apply {
                action = ExPickoVpnService.ACTION_START
                putExtra(ExPickoVpnService.EXTRA_PAYLOAD, payloadJson)
                putExtra(ExPickoVpnService.EXTRA_UI_VISIBLE, isUiForeground)
            }
            ContextCompat.startForegroundService(this, intent)
        } catch (t: Throwable) {
            VpnStateHolder.update(
                VpnSnapshot(
                    status = "disconnected",
                    configId = null,
                    error = t.message ?: "Unable to launch VPN service",
                    errorTimestamp = System.currentTimeMillis()
                )
            )
        }
    }

    fun stopVpnService() {
        runOnUiThread {
            try {
                val intent = Intent(this, ExPickoVpnService::class.java).apply {
                    action = ExPickoVpnService.ACTION_STOP
                }
                startService(intent)
            } catch (_: Throwable) {
                val disc = VpnSnapshot(status = "disconnected", configId = null).toJson()
                cachedVpnStateJson = disc
                VpnStateHolder.update(VpnSnapshot(status = "disconnected", configId = null))
            }
        }
    }
}
