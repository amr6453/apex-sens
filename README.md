# Apex Sens — الـsens بتاعك غلط؟

اختبار 3D لحساسية الماوس في **Apex Legends** (بثابت محرك Source `m_yaw = 0.022` مع دعم الـ`FOV`، تحليل الـ`Flick` والـ`Tracking`، وأداة قياس الـ`DPI` بكارت البنك).

## المميزات
- **حسابات Apex Legends الحقيقية:** حساب `eDPI` و `cm/360` وإسقاط 3D مطابق للـ`FOV` بتاعك (`70` – `110`).
- **ساحة 3D Firing Range:** اختبارات Flick و Strafe Tracking و Cover Peek بمسافات `8m` و `18m` و `35m`.
- **وضعان للعب:**
  - **سريع (دقيقة):** تسخين + تحليل Flick + تحليل Tracking.
  - **الكامل (4 دقايق):** 6 جولات عمياء لتجربة 3 حساسيات مختلفة بدون ما تعرف + جولة Peek لتحديد الرقم المثالي.
- **قياس الـDPI بكارت البنك:** 3 قياسات باستخدام Raw Pointer Lock.
- **نتائج مفصّلة + كارت مشاركة 9:16:** 4 تبويبات (الحكم، الـFlick والـTracking مع Scatter Plot، قريب وبعيد، سجل التطور) + تحميل صورة `1080×1920` جاهزة للـStories/Reels.

## التشغيل محليًا
المشروع مبني بـ HTML / CSS / Vanilla JS بدون أي dependencies. تقدر تشغّله بأي سيرفر محلي:

```bash
# باستخدام Python
python3 -m http.server 4173

# أو باستخدام Node (npx)
npx serve .
```
وبعدها افتح `http://localhost:4173` من Chrome أو Edge.

## النشر على Vercel
اربط الـRepository ده بحسابك على Vercel وهيشتغل مباشرة كـ Static Site بدون أي إعدادات build.

---
*معمول لمجتمع Apex Legends، ومش تابع لـ EA أو Respawn Entertainment.*
