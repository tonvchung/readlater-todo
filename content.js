// 稍后看 - content script：读取页面视频状态 + 上报页面是否含可播放视频
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "GET_VIDEO_STATE") {
    const videos = Array.from(document.querySelectorAll("video"));
    if (!videos.length) {
      sendResponse({ hasVideo: false });
      return;
    }
    // 优先取正在播放的视频，其次取尺寸最大的
    const playing = videos.find(v => !v.paused && v.currentTime > 0);
    const target = playing || videos.reduce((a, b) =>
      (a.clientWidth * a.clientHeight >= b.clientWidth * b.clientHeight) ? a : b);
    sendResponse({
      hasVideo: true,
      currentTime: target.currentTime,
      duration: target.duration || 0
    });
  }
});

// ---------- 上报"页面是否有可播放视频"，控制右键菜单项显隐 ----------
function hasPlayableVideo() {
  return Array.from(document.querySelectorAll("video"))
    .some(v => v.readyState >= 1 && (v.duration || 0) > 0);
}

function reportVideoState() {
  try {
    chrome.runtime.sendMessage({
      action: "VIDEO_STATE",
      hasVideo: hasPlayableVideo()
    });
  } catch (e) { /* 扩展重载等场景忽略 */ }
}

// 初次上报 + 视频加载/播放状态变化时上报 + 兜底轮询
reportVideoState();
document.addEventListener("loadedmetadata", reportVideoState, true);
document.addEventListener("play", reportVideoState, true);
document.addEventListener("emptied", reportVideoState, true);
setInterval(reportVideoState, 3000);
