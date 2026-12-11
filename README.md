# Prism PDF

Free all-in-one PDF app for Android 10+. Glass UI, works fully offline, nothing is uploaded.

**Features:** document scanner (camera or gallery, auto edge detect, crop, rotate, Magic / B&W / Gray filters, brightness and contrast), photos to PDF, compress (4 levels + black and white), merge, split and extract, organize pages (reorder / rotate / delete), sign, watermark (any language), page numbers, PDF to images, in-app viewer, My Files library.

## APK kaise banaye (GitHub se, bina kuch install kiye)

1. github.com pe naya repository banao (naam kuch bhi, e.g. `prism-pdf`).
2. Is folder ki saari files us repo me upload karo (Add file > Upload files). `.github` folder bhi upload hona chahiye.
   Agar `.github` folder upload nahi ho raha, to repo me "Add file > Create new file" se naam `.github/workflows/build-apk.yml` likho aur is repo wali file ka content paste karo.
3. Upload hote hi **Actions** tab me "Build Android APK" apne aap chalega (5 to 10 minute). Na chale to Actions > Build Android APK > **Run workflow**.
4. Green tick aane ke baad us run pe click karo. Neeche **Artifacts** me `Prism-PDF-apk` hoga. Download karo, zip extract karo, andar `app-debug.apk` milega.
5. Phone me `app-debug.apk` kholo, "Install unknown apps" allow karo, install karo.

Android 10 ya usse upar ke phone pe chalega.

## Computer pe test karna (optional)

```
npm install
npm run dev
```

## Notes

- Compress: Balanced, Strong, Extreme har page ko image bana ke chhota karte hain, isliye text select nahi hota. Lossless text ko waisa hi rakhta hai.
- Save / Share button Android ka share sheet kholta hai (Drive, Files, WhatsApp, Gmail). Files app ke andar "My Files" me bhi hamesha rehti hain.
- Abhi included nahi: OCR (scan se editable text) aur password lagana. Dono ke liye bada offline engine chahiye, baad me add kiye ja sakte hain.
