package com.myrnapp.telecom

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import android.util.Log

class PhoneStateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == "android.intent.action.PHONE_STATE") {
            val stateString = intent.getStringExtra(TelephonyManager.EXTRA_STATE)
            val incomingNumber = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)
            
            Log.d("PhoneStateReceiver", "Call state changed: $stateString, number: $incomingNumber")
            
            val state = when (stateString) {
                TelephonyManager.EXTRA_STATE_IDLE -> "IDLE"
                TelephonyManager.EXTRA_STATE_OFFHOOK -> "OFFHOOK"
                TelephonyManager.EXTRA_STATE_RINGING -> "RINGING"
                else -> "UNKNOWN"
            }
            
            TelecomModule.sendCallStateEvent(state, incomingNumber)
        }
    }
}
