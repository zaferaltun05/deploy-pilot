# DeployPilot

<p align="center">
  <img src="assets/logo.svg" alt="DeployPilot Logosu" width="120" height="120" />
</p>

**DeployPilot**, Node.js 24'ün yerleşik **SQLite (`node:sqlite` WAL)** motoru üzerine kurulu, sıfır harici bağımlılıklı yerel bir uygulama ve sunucu dağıtım yönetim merkezidir. SSH/Docker Compose profilleri, uçuş öncesi ön izleme (dry run), gerçek HTTP/TCP sağlık kontrolleri, canlı log izleme ve sağlık kontrolü başarısız olduğunda otomatik geri alma (rollback) sunar.

- **İngilizce belge:** [README.md](README.md)
- **Kullanıcı Kılavuzu:** [docs/USER_GUIDE.md](docs/USER_GUIDE.md)
- **Mimari:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Güvenlik Politikası:** [SECURITY.md](SECURITY.md)

## Ekran Görüntüleri

| Dağıtım Kontrol Merkezi (Koyu · EN) | Dağıtım Kontrol Merkezi (Açık · TR) |
|---|---|
| ![DeployPilot Koyu EN](docs/screenshots/ops-dark-en.png) | ![DeployPilot Açık TR](docs/screenshots/ops-light-tr.png) |

## Hızlı Başlangıç

Node.js 22.6+ ile `npm install` gerekmeden doğrudan çalışır:
```bash
npm start
```
Tarayıcınızda `http://127.0.0.1:47900` adresini açın.

## Lisans

MIT — bkz. [LICENSE](LICENSE) ve [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
