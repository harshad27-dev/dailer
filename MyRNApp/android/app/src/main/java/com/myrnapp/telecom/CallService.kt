package com.myrnapp.telecom

import android.telecom.Call
import android.telecom.InCallService
import android.util.Log

class CallService : InCallService() {

    override fun onCallAdded(call: Call) {
        super.onCallAdded(call)
        Log.d("CallService", "📞 Native Call Added: ${call.details}")
        
        val phoneNumber = call.details.handle?.schemeSpecificPart ?: ""
        
        // Listen to call lifecycle changes
        call.registerCallback(object : Call.Callback() {
            override fun onStateChanged(call: Call, state: Int) {
                super.onStateChanged(call, state)
                Log.d("CallService", "📞 Call State Changed: $state")
                
                val reactState = when (state) {
                    Call.STATE_DIALING  -> "CALLING"
                    Call.STATE_RINGING  -> "RINGING"
                    Call.STATE_ACTIVE   -> "CALL_ACTIVE"  // Customer answered — distinct from OFFHOOK
                    Call.STATE_DISCONNECTED -> "IDLE"
                    else -> null
                }
                
                if (reactState != null) {
                    // Emit state back to React Native
                    TelecomModule.sendCallStateEvent(reactState, phoneNumber)
                }
            }
        })
    }

    override fun onCallRemoved(call: Call) {
        super.onCallRemoved(call)
        Log.d("CallService", "📞 Native Call Removed")
        TelecomModule.sendCallStateEvent("IDLE", null)
    }
}
