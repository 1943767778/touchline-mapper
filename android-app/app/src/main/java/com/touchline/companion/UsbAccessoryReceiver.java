package com.touchline.companion;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.hardware.usb.UsbManager;

/** 接收 AOA accessory 插入/拔出事件，拉起桥接服务。 */
public class UsbAccessoryReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (UsbManager.ACTION_USB_ACCESSORY_ATTACHED.equals(action)
                || UsbManager.ACTION_USB_ACCESSORY_DETACHED.equals(action)) {
            Intent svc = new Intent(context, BridgeService.class);
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                context.startForegroundService(svc);
            } else {
                context.startService(svc);
            }
        }
    }
}
