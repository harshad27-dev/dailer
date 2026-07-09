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
                
                // NOTE: we deliberately do NOT emit IDLE here. Call end is owned by the
                // runtime TelephonyCallback in TelecomModule, which attaches the exact
                // Call Log duration. Emitting IDLE here too caused duplicate "0s" events.
                val reactState = when (state) {
                    Call.STATE_DIALING  -> "CALLING"
                    Call.STATE_RINGING  -> "RINGING"
                    Call.STATE_ACTIVE   -> "CALL_ACTIVE"  // Customer answered — distinct from OFFHOOK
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
        // IDLE is emitted by TelecomModule's runtime TelephonyCallback (with Call Log
        // duration). Not emitting here avoids duplicate call:ended events.
    }
}
