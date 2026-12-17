package com.expicko.vpn

import android.webkit.JavascriptInterface

class NativeBridge(private val activity: MainActivity) {

    @JavascriptInterface
    fun isNativeAndroid(): Boolean = true

    @JavascriptInterface
    fun consumeColdLaunch(): Boolean {
        return try {
            AppLaunchState.consumeColdLaunch()
        } catch (_: Throwable) {
            true
        }
    }

    @JavascriptInterface
    fun openExternalUrl(url: String) {
        try {
            activity.openExternalUrl(url)
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun getAppIcon(): String {
        return try {
            activity.getActiveAppIconId()
        } catch (_: Throwable) {
            "original"
        }
    }

    @JavascriptInterface
    fun setAppIcon(iconId: String): Boolean {
        return try {
            activity.requestChangeAppIcon(iconId)
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun startVpn(payloadJson: String) {
        try {
            activity.requestStartVpn(payloadJson)
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun stopVpn() {
        try {
            activity.stopVpnService()
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun getVpnState(): String {
        return try {
            activity.getCurrentVpnStateJson()
        } catch (_: Throwable) {
            "{}"
        }
    }

    @JavascriptInterface
    fun readClipboard(): String {
        return try {
            activity.readSystemClipboard()
        } catch (_: Throwable) {
            ""
        }
    }

    @JavascriptInterface
    fun writeClipboard(text: String): Boolean {
        return try {
            activity.writeSystemClipboard(text)
        } catch (_: Throwable) {
            false
        }
    }

    @JavascriptInterface
    fun exportFile(fileName: String, content: String) {
        try {
            activity.requestExportFile(fileName, content)
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun pingAsync(reqId: String, payloadJson: String) {
        try {
            activity.runAsyncBridgeTask(reqId) {
                NetworkProbe.ping(activity.applicationContext, payloadJson)
            }
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun fetchSubscriptionAsync(reqId: String, url: String) {
        try {
            activity.runAsyncBridgeTask(reqId) {
                NetworkProbe.fetchSubscription(url)
            }
        } catch (_: Throwable) {
        }
    }

    @JavascriptInterface
    fun geoipAsync(reqId: String, hostsJson: String) {
        try {
            activity.runAsyncBridgeTask(reqId) {
                NetworkProbe.geoip(hostsJson)
            }
        } catch (_: Throwable) {
        }
    }
}
