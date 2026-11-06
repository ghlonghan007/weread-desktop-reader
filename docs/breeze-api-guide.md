# Breeze 云端 API

语音设置选择“Breeze 云端 API”，填写独立API Key与voice_id，保存或试听。本机已按用户提供的密钥加密配置，输入框留空保留，界面不回显。当前默认voice_id为`voc_xeh3w54cqvnp`，真实连接检查返回名称Julian。模型固定`breeze-tts-2`，输出MP3；不需要本机加载语音模型。

正文会发送至Breeze官方`https://api.breeze.blue`，消耗账户额度。云端、302、本地Breeze和正文Agent各自保存配置；切换不会把密钥发给其他供应商。删除密钥仅清理当前渠道的本机保存项，环境变量仍需自行管理。支持`BREEZE_API_KEY`环境变量。

“检查连接与音色”使用GET，不生成语音。“试听”先保存再生成短句并播放；本轮真实GET及短句试听均通过。整页朗读共用一键开始、缓存、进度、暂停和自动翻页。不会因为接口错误自动重试合成，也不回退其他渠道；202响应只查询并下载原生成任务，不再POST。

实现遵循[官方TTS文档](https://docs.breezeblue.ai/api-reference/text-to-speech/convert-text-to-speech)的`xi-api-key`鉴权、`voice_id`路径、`model_id`正文及`output_format=mp3`参数。请求限定官方主机，重定向拒绝，响应有大小/超时/音频格式检查，错误不回传供应商正文。密钥不会进入安装包或源码。
