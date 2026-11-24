# İstem: V1 kural fix1 (Miraç kararları, 11-25)

Terminal YOK. YALNIZ `okey-kural/`. Mevcut testler geçmeye devam etmeli; davranışı değişen testleri güncelle.

1. **Okey soldan alınıp kullanılırsa `SoldanKullanilan` cezası YAZILMAZ.** Gerçek okey (joker) taşı atılıp sağdaki oyuncu soldan alıp kullanırsa atana yalnız mevcut `OkeyAtma` +101 kalır; ×10 eklenmez. Sahte okey ve diğer tüm taşlar için ×10 aynen sürer. Test: okey atılıp soldan kullanılınca atanın cezaları yalnız [OkeyAtma 101].
2. **Çift işlemede (`Hamle::CiftIsle`) `Islenen` cezası YAZILMAZ** (hiç kimseye). Tek taşlık `Isle` için `Islenen` cezası aynen sürer. Soldan alınan taş çift işlemede kullanılırsa `SoldanKullanilan` (×10, okey hariç) aynen yazılır. Testleri güncelle.

Rapor `RAPOR-V1-kural-fix1.md`, kısa, dosya:satır. Commit atma.
