<div align="center">

# 📣 FB Group Poster

### Post to many Facebook groups, simply and safely ⚡

![Manifest V3](https://img.shields.io/badge/Manifest-V3-blue?style=for-the-badge&logo=googlechrome&logoColor=white)
![Chrome](https://img.shields.io/badge/Chrome-Supported-success?style=for-the-badge&logo=googlechrome&logoColor=white)
![Edge](https://img.shields.io/badge/Edge-Supported-0078D7?style=for-the-badge&logo=microsoftedge&logoColor=white)
![Local Only](https://img.shields.io/badge/Runs-100%25%20Local-orange?style=for-the-badge)
![Free](https://img.shields.io/badge/Price-Free-brightgreen?style=for-the-badge)

</div>

---

## ✨ What is it?

**FB Group Poster** is a free browser extension for **Google Chrome**, **Microsoft Edge**, and other Chromium browsers.
It publishes your posts to the Facebook groups you've already joined, with a simple interface and full control. 🎯

> 🔒 Everything runs **locally in your browser**. No servers, no accounts, no data leaves your device.

---

## 🚀 Features

| | Feature | Description |
|---|---|---|
| 📝 | **Multi-group posting** | Post to all or selected groups in one run |
| 🖼️ | **Image support** | Send all images, only the first, or a random one |
| 🔤 | **Text-only fallback** | If an image upload fails, the post is sent as text |
| 🎲 | **Spintax** | Vary your text automatically, e.g. `{Hello\|Hi\|Hey}` |
| 🔁 | **Template rotation** | Fixed, round-robin, or random templates |
| 🔀 | **Shuffle order** | Randomize the order of groups |
| ✅ | **Post verification** | Confirms that the post actually appeared |
| 🧹 | **Markdown stripping** | Cleans markdown symbols before posting |
| 🤖 | **Auto / Semi-auto modes** | Fully automatic or confirm each post yourself |
| 🚫 | **Auto-exclude groups** | Skips groups that need admin approval |

---

## ⏱️ Smart Timing (just 3 controls)

No complicated schedules. You control only:

| Setting | Default | Meaning |
|---|---|---|
| ⏳ `baseDelaySec` | `90` | Wait after the first group |
| ➕ `addMinSec` | `1` | Minimum extra seconds per step |
| ➕ `addMaxSec` | `10` | Maximum extra seconds per step |

**📐 Formula**

```text
wait₁   = baseDelaySec
wait₍ₖ₊₁₎ = waitₖ + random(addMinSec, addMaxSec)
```

👀 **Live preview:** see the first 8 delays, regenerate them with 🔄, and view the total estimated time before you start.

---

## 🛡️ Auto-Exclude Smart Groups

If a group can't be posted to, it's **removed automatically** and moved to the *Excluded Groups* section:

| Reason | Meaning |
|---|---|
| ⏸️ `pending_approval` | Posts need admin approval |
| 🔐 `POSTING_RESTRICTED` | Only admins can post |
| 🚷 `NOT_A_MEMBER` | You're not a member |

♻️ You can **restore** any group, or all of them, at any time.
🛑 The queue pauses only if Facebook suspects an account block (`BLOCK_SUSPECTED`).

---

## 📦 Installation

### ⬇️ Step 1: Download
Choose one:
- 🟢 **Recommended:** go to **[Releases](../../releases)** and download the latest ZIP
- 📥 Or click **Code ▸ Download ZIP**
- 💻 Or clone:
  ```bash
  git clone https://github.com/myammar864-ux/FB-Post-Groups.git
  ```

### 🧩 Step 2: Load into your browser

1. 📂 Unzip the file
2. 🌐 Open the extensions page:
   - Chrome: `chrome://extensions/`
   - Edge: `edge://extensions/`
3. 🛠️ Enable **Developer mode**
4. 📁 Click **Load unpacked**
5. ✅ Select the folder that contains `manifest.json`

> ⚠️ Don't delete or move the folder after installing, or the extension will stop working.

### 🔄 Updating
Replace the files, then click the **Reload 🔄** button on the extension card.

---

## 🧭 How to Use

1. 🔑 Log in to Facebook in the same browser
2. 🧩 Open the extension popup
3. 📥 Click **Fetch Groups** to load your groups
4. ✍️ Write your post and add images
5. ☑️ Choose your groups
6. ⚙️ Adjust the timing if you like
7. ▶️ Click **Start Posting** and confirm the summary (number of groups, estimated time, mode)

---

## ⚙️ Settings Reference

| Key | Type | Default |
|---|---|---|
| `baseDelaySec` | number | `90` |
| `addMinSec` | number | `1` |
| `addMaxSec` | number | `10` |
| `mode` | `"auto"` \| `"semi"` | `"auto"` |
| `stripMarkdown` | boolean | `true` |
| `imageMode` | `"all"` \| `"first"` \| `"random"` | `"all"` |
| `allowTextOnlyFallback` | boolean | `true` |
| `spintaxEnabled` | boolean | `true` |
| `templateRotation` | `"fixed"` \| `"round_robin"` \| `"random"` | `"fixed"` |
| `shuffleOrder` | boolean | `false` |
| `verifyPosts` | boolean | `true` |

---

## 🧪 Self-Tests

1. Open `chrome://extensions/` and click **service worker** on the extension
2. In the Console, run:
   ```javascript
   runSelfTests()
   ```
3. Expected result:
   ```text
   [FBGP] Self-Tests Finished: 42/42 Passed! ✅
   ```
4. Full verification from the terminal:
   ```bash
   node test-full-verification.js
   ```
   ✅ **59/59 tests passed**

---

## 🆘 Something went wrong?

1. 📋 Open the extension and scroll to **Logs**
2. 🖱️ Click **Copy Log** (up to 3000 characters of diagnostics)
3. 🐛 Open an **[Issue](../../issues)** and paste the log

---

## 🧱 Tech Stack

![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css3&logoColor=white)
![Chrome Extensions](https://img.shields.io/badge/Chrome%20Extensions-MV3-4285F4?style=flat-square&logo=googlechrome&logoColor=white)

---

## ⚠️ Disclaimer

> 🚨 This tool is **not affiliated with Facebook / Meta**.
> Automated posting may violate Facebook's Terms of Service and can lead to **temporary restrictions or account bans**.
> Use it **responsibly and at your own risk**, with sensible delays, and follow each group's rules. 🙏

---

## 📄 License

Released under the **MIT License** 📝

---

<div align="center">

### 💙 Built by [Ammar](https://github.com/myammar864-ux)

⭐ **If this helped you, star the repo!** ⭐

</div>
