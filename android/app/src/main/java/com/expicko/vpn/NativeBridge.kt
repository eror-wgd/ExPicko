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
    fun ping(payloadJson: String): String {
        return NetworkProbe.ping(payloadJson)
    }

    @JavascriptInterface
    fun fetchSubscription(url: String): String {
        return NetworkProbe.fetchSubscription(url)
    }

    @JavascriptInterface
    fun geoip(hostsJson: String): String {
        return NetworkProbe.geoip(hostsJson)
    }
}
