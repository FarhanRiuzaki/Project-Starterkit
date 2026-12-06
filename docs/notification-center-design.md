# Rancangan notification center global

Status: proposal untuk implementasi, 6 Desember 2026. Pemilik keputusan produk: sponsor; implementasi dan QA mengikuti `docs/team.md`. Dokumen ini belum mengubah aplikasi yang berjalan.

Notification center menjadi satu layanan bersama untuk semua modul. Modul menerbitkan kejadian melalui kontrak bertipe di dalam transaksi bisnis; hub menyimpan intent, menentukan delivery, mengelola inbox dan preferensi, serta menyediakan retry dan investigasi. PostgreSQL dan pg-boss yang sudah tersedia menjadi fondasinya.

Global berarti dapat digunakan lintas modul dan dibuka dari semua halaman signed-in. Global **tidak** berarti setiap pengguna menerima semua kejadian atau dapat melihat data semua space.

Scope rancangan adalah satu deployment aplikasi dengan global records dan spaces existing. Space bukan otomatis tenant organisasi yang terisolasi. Jika nanti satu deployment melayani beberapa organisasi, tenant boundary wajib ditambahkan ke identity, scope, unique keys, RLS, provider credentials, dan policy sebelum melayani data lintas organisasi.

Kebutuhan sponsor yang sudah ditetapkan: ikon lonceng selalu ada di header di sebelah search; notifikasi baru menambah hitungan unread satu; ikon terus bergoyang selama ada unread. Asumsi channel awal: inbox dan email, dengan adapter untuk channel berikutnya. Kapasitas, retention, dan target waktu di bawah adalah usulan yang perlu divalidasi dengan beban nyata.

## 1. Fondasi dan perubahan yang dibutuhkan

| Kondisi repo saat ini | Implikasi rancangan |
| --- | --- |
| `kernel/jobs.ts` menyediakan `enqueue(..., { tx })` melalui `fromDrizzle` | Intent dan job bisa commit bersama perubahan bisnis. |
| Semua queue saat ini memakai policy `stately`, concurrency maintenance 1 | Queue notifikasi perlu policy per queue; jangan menggunakan kunci user/modul untuk menyatukan kejadian yang berbeda. |
| `worker.ts` punya registry handler kosong | Daftarkan handler hub dan jalankan proses worker sungguhan. |
| Compose production belum menjalankan worker | Tambahkan service worker dari image API, dengan health check worker sendiri dan environment minimum. |
| `mailer.deliver()` menangkap error tanpa melemparkannya; `sendMail()` fire-and-forget | Adapter notifikasi harus mengembalikan hasil terstruktur/throw agar kegagalan tidak dianggap sukses. Pertahankan kontrak mailer lama sampai migrasinya tersendiri. |
| BFF membatasi setiap panggilan backend 10 detik | SSE memerlukan jalur streaming khusus yang tetap berada di backend client/catch-all existing. |
| `AppShell` menerima feature space switcher sebagai slot | Notification entry juga diinjeksi melalui slot; shell tidak mengimpor feature. |
| RLS space dan pengecekan permission berlaku per request | Membership lama atau alamat deep link tidak boleh menjadi bukti akses. |

Sumber repo: [job kernel](../apps/api/src/kernel/jobs.ts), [worker](../apps/api/src/worker.ts), [mailer](../apps/api/src/kernel/mailer.ts), [Compose](../docker-compose.yml), [BFF](../apps/web/src/lib/server/backend.ts), [shell](../apps/web/src/components/shell/app-shell.tsx), [space scope](../apps/api/src/modules/spaces/service.ts). Penundaan notifikasi di keputusan produk terdahulu adalah riwayat scope; permintaan sponsor sekarang membuka pekerjaan rancangan, belum menandakan implementasi diterima.

## 2. Alur utama

```mermaid
flowchart TD
  M[Modul bisnis] --> T[Transaksi PostgreSQL]
  T --> B[Perubahan bisnis]
  T --> E[Notification event dan intent]
  T --> Q[Job pg-boss dalam transaksi yang sama]
  Q --> W[Worker hub]
  W --> A[Audience dan authorization]
  A --> I[Inbox per penerima]
  A --> P[Policy, preference, template]
  P --> D[Delivery ledger]
  D --> C[Adapter email atau channel lain]
  C --> R[Hasil, retry, atau dead letter]
  I --> API[API personal dan summary]
  API --> BFF[Next BFF same origin]
  BFF --> UI[Header bell dan notification center]
  I -. invalidate tanpa isi pesan .-> S[SSE dan resync snapshot]
  S --> UI
```

1. Modul memvalidasi operasi dan menulis perubahan bisnis.
2. `notify(tx, ctx, event)` memvalidasi definition/payload/scope, menyimpan event, lalu enqueue dengan transaksi yang sama. Kegagalan persistence membuat transaksi rollback. Putusnya provider email tidak masuk jalur transaksi ini.
3. Setelah commit, worker memproses audience dalam batch terbatas. Untuk setiap batch, inbox item, delivery intent, dan job pengirimannya ditulis secara atomik. Checkpoint batch ikut commit.
4. Pengirim membaca delivery ID, memeriksa ulang akses dan eligibility, lalu menghubungi provider di luar transaksi DB.
5. Inbox menjadi sumber data UI. Sinyal realtime hanya menyuruh browser mengambil data terbaru.

Konsekuensi yang disengaja: database/queue yang gagal menyimpan intent dapat menggagalkan operasi bisnis yang mewajibkan notifikasi. Jangan menangkap error lalu mengaku notifikasi sudah diantrikan. Queue dan definition disiapkan saat startup agar transaksi tidak menunggu initialisasi queue. Jika kelak ada event best-effort, kontraknya harus eksplisit dan tetap tidak boleh mengklaim durable delivery.

Pola transaksi bersama ini menghindari celah “data tersimpan, proses mati sebelum enqueue”; konsumen tetap harus idempotent karena delivery ulang mungkin terjadi. [AWS transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)

## 3. Kontrak modul dan ownership

API publik server-side yang diusulkan:

```ts
await notify(tx, ctx, {
  type: "approvals.request.assigned",
  schemaVersion: 1,
  eventKey: `approval:${request.id}:level:${levelId}:assigned:${assignmentVersion}`,
  scope: request.spaceId
    ? { kind: "space", spaceId: request.spaceId }
    : { kind: "global" },
  subject: { kind: "approval_request", id: request.id, version: assignmentVersion },
  payload: { requestId: request.id, levelId, assignmentVersion },
});
```

Ini kontrak proposal, bukan API yang sudah tersedia. `tx` wajib `InTx`, bukan pool. Actor/request ID diambil dari `ctx`, bukan body browser. Retry operasi yang sama menggunakan `eventKey` yang sama; assignment berikutnya memakai versi baru. Hub mengembalikan event ID dan hasil `created`/`existing`, bukan klaim `sent`.

Setiap modul mengekspor notification definitions yang didaftarkan oleh composition root API **dan** worker. Definition memuat:

| Bagian | Tanggung jawab |
| --- | --- |
| Type dan schema version | Nama stabil seperti `approvals.request.assigned`; zod payload dengan batas ukuran. |
| Scope | Global atau space; subject harus cocok dengan scope. |
| Audience resolver | Menghasilkan user ID yang relevan menurut aturan modul; bukan semua pemegang role bernama Approver. |
| Visibility predicate | Predikat SQL terparameterisasi untuk list/count dan pemeriksaan akses source saat delivery/action. |
| Eligibility resolver | Apakah kejadian masih layak dikirim, misalnya assignment masih aktif. |
| Template version | Judul, body aman, kategori, label action, renderer per channel. |
| Action resolver | Target internal bertipe, dibangun server; akses dan state diperiksa lagi saat dibuka. |
| Policy defaults | Channel, priority, expiry, optional/mandatory, quiet-hours behavior. |

Hub menguasai lifecycle delivery; modul menguasai arti kejadian dan otorisasi domain. Registry dibentuk eksplisit, menolak duplicate type/version dan definition tidak lengkap saat boot. Hub tidak mengimpor modul konsumen; registration disuntikkan dari composition root untuk menghindari circular imports.

Tidak ada endpoint browser untuk mengirim notifikasi arbitrary, memilih penerima sembarang, memasukkan HTML bebas, atau memasukkan URL eksternal. Integrasi eksternal nanti melalui adapter inbound tersendiri dengan identitas service, scope, rate limit, dan idempotency; bukan membuka SDK internal ke publik.

## 4. Audience dan batas akses

Audience adalah user ID, bukan alamat email yang disalin pemanggil. Alamat delivery diambil dari akun aktif, mengikuti kebijakan verifikasi alamat. Deduplikasi dilakukan sesudah menggabungkan pengguna langsung, role, dan space role.

- Assignment kecil: simpan snapshot user ID yang eligible dalam transaksi assignment. Keputusan approver memakai rule approvals existing: aktif, anggota space jika diperlukan, memenuhi permission dan group/level, bukan pembuat atau orang yang sudah memutuskan bila aturan melarangnya.
- Audience besar: simpan selector yang diizinkan server beserta versi dan mode `resolve_at_dispatch`; paginasi stabil per user ID, checkpoint durable. Semantiknya adalah anggota yang memenuhi syarat saat diproses, bukan janji snapshot historis. Mode “anggota tepat saat kejadian” memerlukan snapshot tersendiri sebelum fan-out dan tidak boleh ditiru dengan scan live bertahap.
- Semua mode memeriksa ulang user aktif, membership, permission/resource access, preferensi, dan relevansi sebelum pengiriman eksternal.
- Permission atau membership yang dicabut menghilangkan item dari list, detail, search, count, dan action pada request berikutnya. Cek ini bukan sekadar menyembunyikan link di frontend.
- Superadmin tidak otomatis menjadi recipient semua inbox. Permission operasional hub tidak memberikan akses isi inbox pengguna lain.
- Global inbox menggabungkan notifikasi pribadi global dan space yang masih boleh diakses. Pergantian space aktif tidak mengubah badge global. Filter space hanya mengubah daftar yang sedang dilihat.
- Informasi yang sudah dikirim keluar tidak bisa ditarik kembali. Email default menggunakan salinan minimal, seperti “An item needs your review”, tanpa catatan sensitif; detail dibuka melalui autentikasi. Recheck tepat sebelum send memperkecil race, tetapi tidak menjamin pencabutan akses yang bersamaan bisa menarik email yang sudah diterima provider.

Tabel dengan `space_id` nullable memakai forced RLS `space_or_global(space_id)` dan didaftarkan dengan alasan di `GLOBAL_OR_SPACE`. Seluruh akses memakai `withSpace`, termasuk worker dengan scope sempit dari job internal. RLS ini membatasi space, **bukan** otomatis membatasi recipient: query personal wajib menambahkan `recipient_id = ctx.user.id` dan predikat domain. Tes wajib membuktikan kedua batas tersebut. Untuk memperkuat recipient isolation di level DB kemudian, diperlukan rancangan policy dan perubahan architecture tests tersendiri; jangan mengklaim policy existing sudah melakukannya.

Job hanya membawa event/delivery ID serta scope minimum, bukan body pesan atau email. Worker memvalidasi ID-scope terhadap ledger. Rekonsiliasi menyisir scope yang ada per batch, tidak memakai koneksi superuser atau scope wildcard. Tidak ada network call selama transaksi RLS terbuka.

## 5. Model data

| Tabel | Data dan invariant utama |
| --- | --- |
| `notification_events` | ID, type/schema version, event key, scope, subject/version, actor, occurred/created time, payload minimum, template/policy version, dispatch status/checkpoint, expiry. Unique `(type, event_key)` dalam deployment; key wajib memasukkan scope bila ID domain tidak global. |
| `notification_recipients` | Snapshot audience yang dibutuhkan, unique `(event_id, user_id)`; status eligibility dan alasan suppress yang aman. |
| `notification_items` | Satu row per `(event_id, recipient_id)`, scope, `inbox_seq`, `read_at`, `archived_at`, `expires_at`, action state, `state_version`. Snapshot teks yang aman atau referensi template immutable. |
| `notification_inbox_state` | Satu row per user: `last_seq` dan revision. Mengurutkan materialisasi/mark-all; bukan cache permission atau bukti count yang selalu benar. |
| `notification_deliveries` | Unique `(event_id, recipient_id, channel, generation)`, status, attempt count, due time, lease/fence, provider ID, result code, destination snapshot terlindungi. |
| `notification_attempts` | Catatan append-only: attempt ID, delivery, timestamp, durasi, klasifikasi hasil, provider reference aman. Tidak menyimpan raw provider response/token. |
| `notification_preferences` | Per user/type/channel, pilihan email, quiet hours, IANA timezone, bell motion, refresh mode; version untuk conditional updates. |

Default policy/template disimpan sebagai definition versioned di code untuk tahap pertama. Editor admin kemudian membutuhkan versi immutable, validasi preview, publish/rollback, dan audit; mandatory policy yang sensitif dapat memakai maker-checker existing. Jangan membuat editor template dan rule engine arbitrary sebelum ada use case.

Payload batas awal 8 KiB per event, hanya field yang diperlukan renderer/resolver. Payload sensitif dan alamat tujuan disimpan terenkripsi dengan AES-GCM dan AAD row, memanfaatkan pola crypto existing. Event key yang sama dengan payload/subject berbeda ditolak sebagai conflict, bukan diam-diam dianggap retry identik.

Index awal: unique event key; unique event-recipient; `(recipient_id, inbox_seq DESC)`; partial index inbox aktif/unread; `(status, next_attempt_at, id)` untuk delivery due; `(event_id, recipient_id)` untuk audience checkpoint; `(space_id, id)` untuk rekonsiliasi scoped. Hindari query per row: visibility/count memakai predikat SQL atau join yang dibatasi, bukan memuat semua notifikasi lalu memfilter di JavaScript.

Scope pada child rows harus konsisten dengan event parent melalui constraint/trigger tervalidasi, termasuk kasus null untuk global; foreign key event ID saja tidak membuktikan kecocokan scope. Eligibility gagal atau definition hilang berarti fail-closed untuk tampilan/count dan suppression/quarantine untuk send, bukan fallback ke pesan global.

## 6. Reliability dan status pengiriman

Jaminan internal: intent durable setelah commit; eksekusi worker dapat berulang; uniqueness ledger menghasilkan paling banyak satu inbox item per event dan recipient. Ini tidak menjanjikan exactly-once email di luar database.

| State delivery | Makna |
| --- | --- |
| `pending` / `deferred` | Tersimpan, menunggu giliran atau quiet hours. |
| `sending` | Worker memegang lease dan sedang mencoba. |
| `accepted` | Provider/SMTP menerima request; belum bukti masuk mailbox. |
| `delivered` | Hanya jika provider menyediakan receipt terverifikasi. Tidak disimpulkan dari SMTP success. |
| `retry_wait` | Gagal sementara yang diketahui aman untuk retry. |
| `unknown` | Request mungkin diterima, tetapi hasilnya tidak bisa dipastikan. |
| `suppressed` / `cancelled` / `expired` | Tidak dikirim karena kebijakan, akses, relevansi, atau umur. Alasan tercatat. |
| `failed` / `bounced` | Gagal permanen atau receipt bounce. Masuk antrean investigasi. |

Queue yang diusulkan: fan-out dan email memakai policy yang tidak menyatukan event berbeda; reconciliation/housekeeping boleh tetap stately. Ubah `syncQueues` agar policy configurable per queue; jangan mengubah policy maintenance secara diam-diam. Pada pg-boss, policy stately membatasi job per state/key dan memiliki perilaku retry khusus; karena itu identitas event/delivery harus tetap ada di ledger aplikasi. [pg-boss queue policies](https://github.com/timgit/pg-boss/blob/master/docs/api/queues.md)

- Hub menjadi pemilik budget percobaan outbound, misalnya maksimal 8 selama 24 jam, exponential backoff dengan full jitter dan batas delay 30 menit; provider `Retry-After` dihormati dalam batas expiry. Ini parameter awal, bukan SLA.
- pg-boss menyediakan pemicu dan pemulihan worker mati. Redelivery job tidak mereset budget hub. Tidak ada dua scheduler retry independen yang menggandakan percobaan.
- Klaim delivery lewat atomic conditional update/row lock. Lease memiliki fencing version; worker lama tidak boleh menimpa hasil baru. Fencing DB tidak bisa mencegah SMTP menerima side effect dari worker lama, sehingga timeout ambigu tetap `unknown`.
- Adapter provider yang mendukung idempotency memakai key stabil dari delivery ID/generation. SMTP tidak memberi jaminan deduplikasi melalui `Message-ID` saja. Untuk SMTP ambigu, default `unknown` dan investigasi; auto-resend bukan asumsi aman.
- Retry known failure menggunakan delivery yang sama. Replay sengaja dari delivery yang sudah accepted/delivered memerlukan permission, reason, generation baru, dan konfirmasi risiko duplikat. Replay tidak membuat inbox item kedua.
- Circuit breaker dan token bucket dibagi antar worker melalui PostgreSQL, per provider/channel. Provider down tidak menghentikan inbox. Backlog satu modul atau broadcast tidak boleh menghabiskan seluruh slot; sisihkan kapasitas kategori mendesak dan batasi batch.
- Sweeper memulihkan dispatch yang belum selesai, due delivery tanpa job aktif, serta lease basi. Tidak bergantung pada retention job pg-boss untuk audit atau replay.
- Provider receipt jika ditambahkan harus diverifikasi signature, dedup event ID, dan ditangani ketika datang out-of-order. Dilarang menurunkan status `delivered` menjadi `accepted` karena callback terlambat.
- API dan worker mendukung schema/template versi lama selama rolling deploy dan replay window. Type/version tidak dikenal dikarantina dengan alert; tidak dikirim memakai template tebakan.

## 7. Badge, read state, dan realtime

Badge menghitung inbox item yang masih terlihat, unread, belum diarsipkan, dan belum expired. Setiap event baru untuk penerima menambah satu; duplicate delivery, retry email, dan sinyal SSE ulang tidak menambah hitungan. Pembacaan di perangkat lain, pencabutan akses, archive, dan expiry dapat mengurangi hitungan.

Server mengembalikan summary count; browser tidak menjalankan `count++` untuk setiap sinyal. Count 1–99 ditampilkan persis; di atasnya `99+`. Query boleh berhenti pada 100 item eligible dan mengembalikan `countCapped`; jangan menampilkan angka penuh yang tidak dihitung. Semua query list/detail/count memakai visibility yang sama. Response private/no-store; revision inbox saja bukan ETag otorisasi, karena permission bisa berubah tanpa inbox write.

`read`, `seen`, dan `action completed` berbeda:

- Membuka panel tidak menandai semua item dibaca.
- Membuka item atau menekan `Mark as read` menulis `read_at`; failure menampilkan pesan dan menyinkronkan ulang count.
- Menandai read tidak menyetujui request atau menyelesaikan tugas bisnis.
- Action yang selesai dapat tetap menjadi sejarah unread sampai dibaca, tetapi tidak lagi masuk filter `Needs action`. Pengiriman reminder yang tertunda dibatalkan bila action tidak relevan.
- Read/unread/archive adalah mutasi idempotent dengan `state_version`; perubahan lintas perangkat yang stale mendapat conflict dan refetch, bukan menimpa state terbaru tanpa sengaja.

**Mark all as read yang aman terhadap race:** summary/list menyediakan snapshot token yang terikat user, filter, dan batas `inbox_seq`. Insert item memperoleh lock row inbox-state per recipient, mengalokasikan sequence di dalam transaksi yang sama, lalu commit. Mark-all hanya mengubah item eligible dengan sequence sampai batas snapshot; notifikasi yang masuk setelah snapshot tetap unread. Jangan memakai `created_at`, UUIDv7, atau `MAX(id)` sebagai bukti urutan commit. Batch fan-out mengunci user dalam urutan tetap untuk menghindari deadlock; tidak menahan semua user broadcast dalam satu transaksi. UI menampilkan konfirmasi bulk sesuai standar repo dan menyebut cakupan filter.

**Transport bertahap:**

1. Server-prefetch summary di shell; setelah hydration browser membuka SSE same-origin saat tab terlihat/online. Tidak ada polling inbox berkala. Panel fetch saat dibuka. Background/offline menutup koneksi; resume mengambil snapshot terbaru.
2. Realtime: SSE same-origin lewat BFF mengirim `sync`, bukan isi pesan atau delta count. Connect/reconnect selalu fetch summary, preferences, dan inbox aktif. Retry memakai exponential backoff+jitter (maksimal sekitar 30 detik). Kehilangan sinyal dipulihkan dari snapshot ketika reconnect; bukan kehilangan notifikasi.
3. API dapat memakai LISTEN/NOTIFY sebagai wake-up setelah ledger commit. Payload hanya referensi opaque; gagal wake-up tetap pulih lewat rekonsiliasi. PostgreSQL NOTIFY mengirim ke listener yang terdaftar dan membatasi payload; tabel tetap menyimpan data durable. [PostgreSQL 18 NOTIFY](https://www.postgresql.org/docs/18/sql-notify.html)

SSE memerlukan kontrak BFF khusus: endpoint exact allowlist; connect timeout tetap terbatas, batas umur stream terpisah; heartbeat; propagasi abort saat browser putus; tanpa buffer seluruh response; token tetap server-side; tidak ada token di URL. API revalidasi session berkala (15 detik) dan menutup stream saat expired/revoked; fetch konten selalu mengautorisasi ulang. Koneksi stream tidak memegang transaksi atau satu koneksi SQL per user. Implementasi membatasi 8 koneksi per user per proses dan 2.048 per proses; pengujian kapasitas fleet dan limit di ingress tetap pekerjaan operasi. Multi-tab boleh memakai leader/BroadcastChannel sebagai optimasi, dengan fallback independen yang tetap benar dan tanpa isi sensitif dalam broadcast. Browser tidak pernah langsung menghubungi API port 4000.

## 8. Spesifikasi header dan inbox

Urutan di sisi kanan header: **search → notification bell**. Ikon hadir pada semua halaman signed-in, termasuk ketika count 0. Pada halaman wajib ganti password ikon tetap ada dengan penjelasan unavailable; endpoint notifikasi tidak ditambahkan ke bypass password-change. Login tidak memakai header aplikasi.

| Keadaan | Badge | Motion dan interaksi |
| --- | --- | --- |
| Belum ada unread | Tidak menampilkan 0 | Ikon diam; tetap bisa membuka riwayat. |
| Satu unread baru | `1` | Mulai bergoyang; bila sebelumnya 4, menjadi 5 sesudah snapshot server. |
| Ada unread | `1`–`99` atau `99+` | Goyang halus berulang selama unread ada. |
| Panel dibuka | Count tetap | Item tetap unread sampai dibuka/ditandai. |
| Semua item sudah read | Badge hilang | Goyang berhenti dan rotasi kembali netral. |
| Koneksi gagal | Count terakhir dengan indikasi stale | Tidak mengaku count 0; last-known unread tetap mengikuti motion preference. Panel menyediakan retry. |
| Reduced motion atau motion dimatikan | Count tetap | Tidak bergoyang; teks/badge tetap menyampaikan informasi. |

Animasi default menggunakan transform rotasi ikon saja, usulan ±6 derajat dengan siklus halus sekitar 1,8 detik, origin dekat gantungan lonceng. Nilai masuk motion tokens dan CSS shared; tidak memakai timer JavaScript per frame atau menggerakkan button/hit area. Tidak ada flash warna atau suara otomatis. Hentikan saat tab hidden; lanjutkan sesuai snapshot ketika tab kembali. Pengguna dapat mematikan `Animate notification bell` secara persisten tanpa menandai notifikasi read. Reduced-motion OS selalu menang.

Sediakan kontrol pause/off yang dapat ditemukan dari panel dan preferences karena animasi otomatis berkelanjutan membutuhkan kendali pengguna. Jeda hanya selama hover/focus bukan pengganti kontrol permanen. [WCAG Pause, Stop, Hide](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html)

Entry menggunakan Hugeicons dari facade existing, ukuran visual mengikuti header dan hit target minimum 44 px pada touch. Badge punya ruang tetap sehingga perubahan 9 → 10 → 99+ tidak menggeser search. Accessible name: `Notifications, 3 unread`; `aria-expanded` mengikuti panel. Satu live region polite mengumumkan perubahan yang bermakna dan menggabungkan burst; tidak mengumumkan setiap frame animasi atau setiap refetch. Pause live updates tersedia sebagai pilihan refresh manual; notifikasi tetap terkumpul di server dan count terlihat sebagai snapshot dengan waktu terakhir diperbarui.

**Panel cepat desktop/tablet:** judul `Notifications`, tab `Unread`/`All`, daftar terbaru berisi judul singkat, ringkasan aman, modul, label space, waktu relatif, dan indikator unread selain warna. Action utama membuka detail; menu item berisi read/unread/archive. Footer `View all notifications`. Jangan menyetujui tindakan bisnis sensitif langsung dari panel.

**Phone:** lonceng tetap tepat setelah search di baris header; panel menggunakan dialog/bottom sheet existing dengan scrolling internal dan safe-area. Escape/close mengembalikan fokus ke lonceng. Navigasi melalui item memindahkan fokus ke heading halaman tujuan sesuai arrival-focus existing. Konten yang memanjang tidak membuat horizontal scroll.

**Halaman `/notifications`:** header dan `FilterLayout` existing untuk status read, modul, kategori, space, tanggal, dan `Needs action`; paging server sesuai kontrak repo. Empty, loading, error/retry, stale, dan populated state wajib tersedia. Archive adalah penyembunyian personal, bukan penghapusan event/audit. Filter dan halaman tersimpan di URL dan mengikuti saved-view/column conventions jika memakai DataTable. Preferences pribadi berada di `/me/notifications`; console operasional ada di `/notifications/operations` dengan permission terpisah.

Wireframe perilaku, bukan desain visual final:

```text
Breadcrumb                        [Search] [Bell 3]
                                            |
                         Notifications      |
                         [Unread] [All]     |
                         Approval needs review
                         Approvals · Space Demo · 2m
                         [Open request] [More]
                         -------------------
                         View all notifications
                         Turn off bell animation
```

## 9. API dan integrasi frontend

Semua URL browser `/api/...` diteruskan catch-all ke `/v1/...`. Personal endpoint memakai live session (`guard: null`), recipient dari ctx, CSRF pada mutation, body 64 KiB, id UUID, dan check order repo. Tidak ada parameter `userId` untuk membaca inbox orang lain.

| Endpoint API | Kontrak |
| --- | --- |
| `GET /v1/notifications` | Daftar personal, filter dan pageQuery standar; allowlisted sort, stable tie-breaker. |
| `GET /v1/notifications/summary` | Count capped, hasUnread, snapshot token, freshness metadata; exception non-list terdokumentasi. |
| `GET /v1/notifications/:id` | Item milik caller yang masih visible; IDOR/akses hilang 404. |
| `PATCH /v1/notifications/:id` | Read/unread/archive + expectedVersion; perubahan personal saja. |
| `POST /v1/notifications/read-all` | Snapshot token dan filter bound; hasil jumlah diubah dan summary terbaru. |
| `GET /v1/notifications/preferences` | Personal preference object; exception non-list terdokumentasi. |
| `PATCH /v1/notifications/preferences` | Kanal, quiet hours, motion, refresh; mandatory policy tidak dapat dinonaktifkan melalui request. |
| `GET /v1/notifications/stream` | Tahap realtime; exception non-list/stream terdokumentasi, bukan route Next baru. |
| `GET /v1/notifications/operations/deliveries` | Daftar metadata delivery untuk permission `notification.view`; tetap scope-aware dan masked. |
| `POST /v1/notifications/operations/deliveries/:id/retry` | Known retryable failure saja; `notification.manage`, reason, idempotency, audit. |

Route statis didaftarkan sebelum `/:id`. Permission baru mengikuti vocabulary existing: `notification.view`, `notification.manage`, `notification.debug`; debug detail harus scope-limited dan diaudit, bukan hak membaca setiap pesan. Replay sengaja dan policy editor adalah tambahan fase berikutnya dengan kontrak tersendiri.

Tambahkan contracts di `packages/shared/src/contracts/notifications.ts`, query keys/prefetch di library existing, module API `modules/notifications`, dan web `features/notifications`. `(main)/layout.tsx` menginjeksi `<NotificationEntry />` ke `AppShell` lalu `TopBar`, sama seperti SpaceSwitcher. Feature lain tidak mengimpor feature notifications. Template frontend berupa data standar; tidak ada renderer dinamis yang mengimpor feature pemilik kejadian.

## 10. Preferensi, keamanan, dan operasi

Kategori awal: `action_required`, `activity`, `system`, `security`; priority terpisah dari kategori. Mandatory hanya ditentukan definition/policy yang berwenang, bukan flag bebas dari caller. Inbox awal always-on untuk tipe yang terdaftar; email default ditentukan per tipe. Setting user dapat mengurangi channel opsional. Quiet hours menunda email sampai jam lokal berikutnya, tidak menunda penyimpanan inbox. Persist due time UTC dan IANA timezone; perubahan timezone, DST, expiry, serta perubahan preference dievaluasi lagi sebelum send.

OTP, password-reset token, recovery code, dan secret tidak masuk payload inbox generik. Pengiriman kredensial tetap di flow auth existing sampai ada desain migration khusus. Type security dalam hub cocok untuk pemberitahuan kejadian aman, bukan membawa proof autentikasi.

Audit mencatat publish/rollback policy, retry/replay admin, suppression override, dan akses debug. Delivery attempt memakai ledger operasional tersendiri agar activity log bisnis tidak penuh per polling/read. Logs hanya IDs, type, duration, status, dan sanitized codes; subject/body/email, URL bertoken, serta raw provider error tidak masuk log. Email renderer memakai escaping; tidak ada HTML dari user atau `dangerouslySetInnerHTML`.

Usulan retention: inbox/event 90 hari, attempt detail 30 hari, ledger metadata 180 hari. Dedupe identity/tombstone disimpan setidaknya selama window replay yang diizinkan; replay event yang melewati window ditolak sehingga purge tidak mendadak membuat duplikat. Nilai final mengikuti kebijakan organisasi. Penghapusan akun menganonimkan/menghapus payload personal sesuai policy; archive UI tidak sama dengan retention deletion. Partitioning baru diterapkan setelah ukuran/query membuktikan kebutuhan; unique event key lintas partisi waktu memerlukan ledger identitas tersendiri.

Metric minimum: oldest dispatch age, fan-out lag, delivery due lag, accepted/failed/unknown/suppressed per type/channel, retry count, lease expiry, dedupe conflict, queue depth, SSE connection/reconnect, latency list/summary. Tidak memakai recipient ID sebagai label metric. Alert mengutamakan umur backlog dan peningkatan failure/unknown, bukan jumlah job saja.

Worker memakai pool sendiri dan account DML; rahasia SMTP/encryption hanya pada worker yang membutuhkannya. Health check membuktikan loop hidup, sementara readiness/alert juga memeriksa progres queue; health 200 tidak membuktikan email terkirim. Shutdown berhenti mengambil job, memberi grace untuk attempt aktif, lalu melepas lease secara terukur. Database backup/restore drill mencakup ledger + pg-boss; setelah restore, pengiriman eksternal dipause untuk rekonsiliasi karena DB yang dipulihkan tidak membatalkan email yang sudah terkirim.

## 11. Target kapasitas dan penerimaan

Profil uji awal yang diusulkan: 10.000 akun, 1.000 sesi aktif, 100.000 inbox item baru/hari, burst 200 item/detik selama 5 menit. Ini target benchmark awal, bukan kapasitas yang sudah dibuktikan. Ukur jumlah item setelah fan-out, bukan hanya jumlah domain event. Atur batch awal 100 recipient dan concurrency berdasarkan pool, waktu query, serta provider limit.

Target awal pada profil yang disepakati: p95 summary/list <200 ms, p95 event-ke-inbox <5 detik, UI realtime <10 detik; Implementasi memakai push; angka p95 tetap perlu benchmark beban yang disepakati. Target email hanya waktu attempt/accepted ketika provider sehat, bukan mailbox delivery. Quiet hours dan throttling yang disengaja diukur terpisah dari error lag. SLO/availability final harus ditetapkan setelah benchmark dan operasi terukur.

| Kasus wajib diuji | Hasil yang diharapkan |
| --- | --- |
| Business rollback atau enqueue gagal | Tidak ada committed event, inbox, atau email job untuk perubahan yang rollback. |
| Publish key sama dua kali, concurrent | Satu event dan satu item per penerima; payload berbeda ditolak. |
| Dua worker memproses delivery sama | Atomic claim; hasil worker basi ditolak; batas SMTP ambiguity tetap diuji. |
| Crash setelah inbox commit sebelum job ack | Retry tidak membuat item/count kedua. |
| Timeout sesudah provider mungkin menerima | `unknown`/rekonsiliasi, bukan klaim delivered atau resend buta. |
| Akses dicabut sesudah enqueue | Detail, list, count, search dan send menghormati akses terbaru. |
| User A meminta item/preference user B | 403/404 dan tidak ada data/mutation bocor; scope space diuji dengan role DB app. |
| Mutation tanpa CSRF, sesi expired, atau header internal salah | Ditolak sebelum perubahan data; endpoint stream juga tidak menjadi jalur bypass autentikasi. |
| Assignment sudah diputuskan sebelum email dikirim | Reminder stale suppressed; action membuka state terbaru. |
| Read-all bersamaan dengan item baru | Snapshot lama read, item baru tetap unread dan bell tetap beranimasi. |
| Dua tab read/unread bertabrakan | Konflik versi dipulihkan, badge cocok dengan server, tidak negatif. |
| SSE putus, out-of-order, atau duplikat | Re-fetch snapshot; tidak kehilangan inbox atau menambah count palsu. |
| Provider outage dan satu modul flood | Inbox tetap jalan; channel/type lain mendapat kapasitas; backoff dan alert bekerja. |
| Reduced motion, motion off, keyboard/touch | Badge tetap informatif; tidak ada animasi yang dipaksa; focus kembali tepat. |
| 0, 1, 9, 10, 99, 100+ unread | Bell default terlihat, badge benar, tanpa layout shift di 360/390/834/1440 px. |
| Rolling deploy, template lama, poison payload | Version lama kompatibel atau dikarantina; queue lain tetap berjalan. |
| Retention, replay, restore | Dedupe window jelas; tidak terjadi pengiriman ulang massal tanpa keputusan operator. |

Lokasi tes: API unit/integration dalam folder tests modul; contract/architecture dan RLS di tests existing; web hook/component di samping sumber; Playwright untuk header, badge, fokus, permission, motion, reconnect, multi-tab dan lima state. Sebelum merge implementasi: `bun run check`, E2E terkait, bundle budget, dan load/crash-injection sesuai target. Proposal ini sendiri belum menjalankan pengujian notifikasi karena fiturnya belum diimplementasikan.

## 12. Urutan implementasi

1. **Fondasi durable:** contracts/registry, migrations dan RLS, event ledger + transactional enqueue, inbox/read state, worker deployment, satu consumer approvals. Definition API/worker sama, dedupe dan rollback diuji dahulu.
2. **Pengalaman default:** bell setelah search, count server, looping motion + off/reduced-motion, panel responsive, `/notifications`, preferences, prefetch + visible-tab SSE. Semua signed-in page mendapatkan slot secara otomatis.
3. **Email yang dapat dioperasikan:** adapter dengan outcome terstruktur, durable delivery/attempt, retry/unknown/suppression, rate limit, dead-letter console, monitoring. Tidak merilis klaim reliable email hanya karena `sendMail()` dipanggil.
4. **Realtime dan skala:** SSE BFF dengan reauth/capacity sudah terpasang; fan-out/load benchmark, crash-injection, restore drill, alert dan runbook. Ini melengkapi target enterprise yang diusulkan; fase 1–2 saja belum membuktikan seluruhnya.
5. **Ekstensi berdasarkan kebutuhan:** adapter Slack/Teams/web push, digest, policy editor berversi, scheduling dan escalation. Reminder/escalation ditetapkan modul pemilik workflow; hub hanya menjadwalkan dan mengirim. Consent/provider secrets, receipt dan security policy disiapkan per channel.

Consumer pertama yang disarankan: `approvals.request.assigned` dan `approvals.request.decided`, lalu satu tipe dari modul berbeda, misalnya status connector yang membutuhkan perhatian. Dua consumer membuktikan hub benar-benar reusable sebelum API dipermanenkan. Modul berikutnya cukup menambah definition + publisher dalam transaksi + contract tests; tidak perlu menambah kode di header atau mengimplementasikan retry sendiri.

## Status implementasi — 6 Desember 2026

Tahap in-app sudah diimplementasikan: registry bertipe dan berversi, `notify(tx, ctx, event)` bersama transaksi bisnis, event terenkripsi, fanout pg-boss dengan checkpoint per batch, inbox recipient-owned, pembatasan akses ulang, snapshot mark-all-read, versi read/archive/preferences, header bell setelah search, badge 99+, animasi sampai unread habis, pause tersimpan, reduced motion dan SSE same-origin tanpa polling browser. Workflow submit/publish/reject menjadi integrasi pertama. Worker dijalankan bersama API/web di compose dan dev; seed/API menutup pool producer saat selesai.

Cakupan tahap ini tidak mencakup email, konsol operasional/replay, maupun pembuktian SLO/kapasitas enterprise. Tabel delivery/attempt dan helper retry/quiet hours merupakan fondasi fase email, bukan bukti bahwa email sudah aktif. Notifikasi historis sebelum integrasi tidak dibuat ulang; bell kosong tetap tampil. Scope space diuji dengan role aplikasi tanpa BYPASSRLS.

### Revisi realtime — 6 Desember 2026

`GET /api/notifications/stream` melewati catch-all/backend client existing; handshake 10 detik, batas body 6 menit, stream API berputar tiap 5 menit. Heartbeat 15 detik menjaga koneksi dan mengecek sesi, bukan mengambil inbox berkala. Tidak ada token dalam URL, payload SSE hanya `sync`/`session-ended`. Worker dan mutation read/archive/preferences memanggil `pg_notify` dalam transaksi, sehingga rollback tidak mengirim sinyal. API memakai satu koneksi LISTEN bersama per pool; koneksi PostgreSQL harus langsung atau session pooling. Queue fanout juga memakai notify untuk membangunkan worker. Source of truth tetap inbox durable; recovery mengambil snapshot penuh pada reconnect/resume. Tidak ada perubahan visual komponen starterkit.
