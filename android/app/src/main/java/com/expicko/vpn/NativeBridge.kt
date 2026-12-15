package com.expicko.vpn

import android.webkit.JavascriptInterface

class NativeBridge(private val activity: MainActivity) {

    @JavascriptInterface
    fun isNativeAndroid(): Boolean = true

    @JavascriptInterface
    fun startVpn(payloadJson: String) {
        activity.requestStartVpn(payloadJson)
    }

    @JavascriptInterface
    fun stopVpn() {
        activity.stopVpnService()
    }

    @JavascriptInterface
    fun getVpnState(): String {
        return VpnStateHolder.snapshot.toJson()
    }

    @JavascriptInterface
    fun readClipboard(): String {
        return activity.readSystemClipboard()
    }

    @JavascriptInterface
    fun writeClipboard(text: String): Boolean {
        return activity.writeSystemClipboard(text)
    }

    @JavascriptInterface
    fun exportFile(fileName: String, content: String) {
        activity.requestExportFile(fileName, content)
    }

    @JavascriptInterface
    fun pingAsync(reqId: String, payloadJson: String) {
        activity.runAsyncBridgeTask(reqId) {
            NetworkProbe.ping(activity.applicationContext, payloadJson)
        }
    }

    @JavascriptInterface
    fun fetchSubscriptionAsync(reqId: String, url: String) {
        activity.runAsyncBridgeTask(reqId) {
            NetworkProbe.fetchSubscription(url)
        }
    }

    @JavascriptInterface
    fun geoipAsync(reqId: String, hostsJson: String) {
        activity.runAsyncBridgeTask(reqId) {
            NetworkProbe.geoip(hostsJson)
        }
    }

    @JavascriptInterface
    fun detectExitCountryAsync(reqId: String, xrayJson: String) {
        activity.runAsyncBridgeTask(reqId) {
            NetworkProbe.detectXrayExitCountryJson(activity.applicationContext, xrayJson)
        }
    }
}
