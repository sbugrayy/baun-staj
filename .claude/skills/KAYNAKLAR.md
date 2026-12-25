# Dışarıdan alınan skill'ler

Bunlar kaynak repolardan olduğu gibi kopyalandı; burada düzenlenmez, güncellemek için kaynaktan yeniden kopyalanır.

| Klasör | Kaynak | Commit | Lisans |
| --- | --- | --- | --- |
| `impeccable` | github.com/pbakaus/impeccable (`plugin/skills/impeccable`) | dfc1d23 | Apache-2.0 |
| `motion-design` | github.com/lottiefiles/motion-design-skill | d77a9fc | MIT |
| `threejs-*` (7 skill) | github.com/cloudai-x/threejs-skills (topluluk, three.js ekibinin değil) | 9dd1234 | MIT |

Impeccable'ın eklentisi yerine yalnız skill'i alındı: eklenti her dosya düzenlemesinde indirilen bir programı kancayla
çalıştırıyor. Skill de `scripts/impeccable` ile aynı programı indirir (sağlama toplamı denetlenir), ama yalnız çağrılınca.
