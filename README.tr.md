<p align="center"><img src="src/web/logo.svg" alt="" width="96" height="96" /></p>

# DeployPilot

Docker Compose uygulamalarını SSH ile kendi sunucularınızda yayına alır, yeni sürümün sağlıklı çalıştığını denetler, çalışmıyorsa önceki sürüme döner. Bilgisayarınızda, tarayıcınızda çalışır; hesap gerekmez.

[English](README.md) · [Kullanım kılavuzu (İngilizce)](docs/USER_GUIDE.md) · [Mimari (İngilizce)](docs/ARCHITECTURE.md) · [Güvenlik (İngilizce)](SECURITY.md)

![Otomatik geri alma](docs/screenshots/rollback-light-tr.png)

## Neler yapar

- **Her yayından önce kontrol listesi.** Bağlantı, sunucu anahtarı, Docker, klasör, boş yer, compose dosyası ve geri dönüş yolu sunucudan okunur. Eksik varsa hiçbir şey değiştirilmez.
- **Geri dönüşlü yayın.** İndirme, başlatma, sağlık denetimi. Sağlıksız sürümün yerine önceki sürüm gelir ve o da denetlenir. Elle de geri dönebilirsiniz.
- **Sağlık denetimi:** web adresi, port ve kapsayıcı durumu; bilgisayarınızdan ya da sunucunun kendisinden.
- **Canlı günlük:** yayın işleminin ve çalışan servislerin günlüğü; tek tek servisleri yeniden başlatma, durdurma, başlatma.
- **Compose dosyası:** Sunucudaki dosyayı gösterir, yoksa küçük bir dosya oluşturur.
- **Profiller ve geçmiş** yerel bir SQLite dosyasında durur; dışa ve içe aktarılabilir. Türkçe ve İngilizce, açık ve koyu.

## Başlatma

[Node.js](https://nodejs.org) 22.18 ya da üstü ve `ssh` programı gerekir (Windows 10/11, macOS ve Linux'ta hazır gelir). Kurulacak başka bir şey yoktur.

ZIP dosyasını [sürümler sayfasından](https://github.com/zaferaltun05/deploy-pilot/releases) indirip `SHA256SUMS.txt` ile karşılaştırın ve açın ya da depoyu klonlayın. Sonra:

```bash
npm start
```

Ekrana yazılan adresi açın; adres, o çalıştırmaya özel erişim anahtarını içerir. Paketteki `start-deploypilot.cmd` ve `start-deploypilot.sh` tarayıcıyı da açar.

Sunucuda POSIX kabuğu, Compose eklentisiyle Docker ve SSH anahtarıyla giren, Docker kullanabilen bir hesap olmalıdır. Compose dosyası `RELEASE_TAG` değişkenini kullanmalıdır:

```yaml
image: "ghcr.io/me/shop:${RELEASE_TAG:?}"
```

## Ne sınandı, ne sınanmadı

Sınamalar gerçek `ssh` programını ve aynı bilgisayardaki gerçek bir SSH sunucusunu kullanır. **O sunucudaki Docker, yerine geçen bir betiktir**: gerçek bir Docker motoru ya da uzak bir canlı sunucu kullanılmadı. Oluşturulan compose dosyası, kuruluysa gerçek `docker compose config` ile denetlenir. Sınamalar Windows 11 ve Node.js 26 ile yapıldı; Linux ile Node.js 22.18 ve 24 için hazırlanan CI henüz çalıştırılmadı. Ayrıntılar: [bilinen sınırlar (İngilizce)](docs/KNOWN_LIMITATIONS.md).

## Nasıl geliştirildi?

DeployPilot, insan yönlendirmesiyle yapay zekâ kodlama ajanları (Claude Code ve Antigravity) kullanılarak geliştirildi. İnceleme notları: [docs/REVIEW.md](docs/REVIEW.md).

## Lisans

[MIT](LICENSE)
