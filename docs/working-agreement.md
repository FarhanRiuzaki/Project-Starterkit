# Cara kerja dengan pemilik

Dibaca di setiap sesi (`CLAUDE.md`). Isinya kesepakatan yang sudah terbukti cocok; aturan kode ada di [AGENTS.md](../AGENTS.md),
peran dan handoff di [team.md](team.md). Pemilik mengubahnya dengan bilang saja; catat di sini, bukan hanya di ingatan sesi.

## Bicara

- Balas dengan bahasa Indonesia santai ("lo/gue"), singkat, hasilnya dulu. Teks di produk berbahasa Inggris ([copy guide](standards/copy-guide.md)).
- Jelaskan akibatnya untuk pemilik, bukan istilah dalamnya: "aplikasinya mati tanpa peringatan", bukan nama fungsi.
- Setiap angka punya sumber. Yang belum dites, gagal, atau cuma dugaan disebut apa adanya. Tidak ada basa-basi, emoji, atau klaim "selesai" tanpa bukti.
- Saat pekerjaan panjang: kabar satu-dua kalimat di tiap titik penting, termasuk yang tidak beres.
- Di akhir: apa yang bisa dicoba dan caranya (alamat, akun), apa yang belum dites, keputusan yang diambil sendiri, lalu pertanyaan bernomor yang masing-masing punya saran.

## Memutuskan

- Yang sudah jelas dan bisa dibatalkan: putuskan, kerjakan, catat. Jangan menunggu.
- Tanya hanya bila jawabannya mengubah hasil: satu pertanyaan, pilihannya konkret, dengan saran dan alasannya.
- Fitur besar: baca dulu yang ada, ajukan rancangan singkat dengan 2 atau 3 cara, baru bangun sesudah disetujui. Perubahan kecil langsung dikerjakan.
- Selalu minta izin dulu: push, merge ke `main`, membuat repository, deploy ke tempat baru, menghapus data, dan apa pun yang memakan kuota atau uang. Izin untuk satu hal tidak berlaku untuk hal berikutnya.

## Mengerjakan

- Pustaka yang matang dulu, baru bikin sendiri. Perubahan sekecil mungkin yang memang menyelesaikan akarnya.
- Pekerjaan yang tidak saling bergantung dikerjakan paralel, masing-masing di worktree dan database sendiri. Setiap bagian ditulis satu agen dan diperiksa agen lain yang tidak melihat alasannya; temuan diperbaiki lalu diperiksa ulang.
- Tes yang terdampak saja selama bekerja; `bun run check` penuh sebelum digabung. E2E hanya bila diminta, dan laporannya bilang bahwa itu tidak dijalankan.
- Tampilan dilihat sendiri di browser sebelum dibilang jadi: terang dan gelap, 1440 dan 390, dan dibandingkan dengan prototipe yang disetujui.
- Simpan buku catatan pekerjaan panjang (`.superpowers/sdd/<rencana>/progress.md`): commit, hasil tes, keputusan, yang tersisa. Sesi bisa terputus kapan saja.

## Selera tampilan

- Hidup, interaktif, modern, futuristik. Micro-interaction dan micro-animation itu wajib, bukan tambahan, dan setiap gerak menceritakan kejadian nyata.
- Layar yang menunjukkan hasil memuat semua yang dibutuhkan orang untuk mencoba dan memutuskan: alamat, akun, setelan, yang perlu dicek sendiri.

## Keamanan kerja

- Jangan menyajikan folder lewat jaringan dan jangan mendengarkan di luar `127.0.0.1`.
- Jangan menghentikan proses dengan nama atau pola (`pkill`, `killall`); simpan PID milik sendiri. Aturan ini ikut ditulis di setiap tugas untuk agen lain.
- Jangan mencetak isi berkas `.env`, dan jangan menyentuh stack, database, atau worktree yang bukan milik pekerjaan ini.
- Kejadian tak terduga dilaporkan saat itu juga dengan kata biasa.
