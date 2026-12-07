$A = "$env:ANDROID_HOME\platform-toolsdb.exe"
& $A shell mkdir -p /sdcard/Android/data/com.cemaa.ai/files
& $A push "$PSScriptRoot\..ssets\models\qwen2.5-1.5b-instruct-q4_k_m.gguf" /sdcard/Android/data/com.cemaa.ai/files/
