import type { User } from '../session';

export interface TourStep {
  /** Adımın geçtiği sayfa; yoksa o an açık sayfada kalınır. */
  path?: string;
  /** Vurgulanacak yer; virgülle ayrılan seçicilerden ekranda görünen ilki. */
  target: string;
  /** Sayfanın menüdeki adı. */
  menu?: string;
  title: string;
  text: string;
}

const LIST = 'main .table, main .empty';
const FIRST_CARD = 'main .card';

/** Menü telefonda üstteki düğmenin arkasındadır. */
const menu = (what: string): TourStep => ({
  target: '.side nav, .menu-btn',
  title: 'Menü',
  text: `${what} Telefonda "Menü" düğmesi hepsini açar, en çok kullanılanlar ekranın altında da durur.`,
});

const tail: TourStep[] = [
  {
    target: '.tabbar a[href="/bildirimler"], .side a[href="/bildirimler"], .menu-btn',
    menu: 'Bildirimler',
    title: 'Bildirimler',
    text: 'Yeni gelişmeler burada birikir, okunmamış sayısı yanında yazar. Sayfanın içinden Telegram hesabınızı bağlarsanız aynı haberler telefonunuza da gelir.',
  },
  {
    target: '.assistant-launcher',
    title: 'Staj asistanı',
    text: 'Staj kurallarını, evrakı ve tarihleri buradan sorabilirsiniz. Cevaplar yol göstermek içindir, kararı Staj Komisyonu verir.',
  },
  {
    path: '/hesap',
    target: '.appearance',
    menu: 'Adınız',
    title: 'Hesabım',
    text: 'Menüde adınıza basınca bu sayfa açılır. Parolanızı ve temayı buradan değiştirir, rehberi istediğiniz zaman yeniden başlatırsınız.',
  },
];

function student(sample: string | null): TourStep[] {
  return [
    menu('Başvurularınız, evrak ve bildirimler burada.'),
    {
      path: '/basvurular',
      target: LIST,
      menu: 'Başvurularım',
      title: 'Başvurularım',
      text: 'Bütün başvurularınız ve son durumları burada listelenir. Ayrıntı için stajın adına basın.',
    },
    {
      path: '/basvurular/yeni',
      target: '.form fieldset:nth-of-type(1)',
      menu: 'Yeni başvuru',
      title: 'Yeni başvuru',
      text: 'Önce bilgilerinizi girersiniz. "Devam et" dediğinizde başvuru taslak olarak kaydedilir ve belge yükleme sayfası açılır.',
    },
    {
      path: '/basvurular/yeni',
      target: '.form fieldset:nth-of-type(2)',
      menu: 'Yeni başvuru',
      title: 'Staj tarihleri',
      text: 'Başlangıç gününü seçin, bitişi "Gün sayısına göre hesapla" bulsun. Pazar ve resmi tatiller sayılmaz; Cumartesi yalnız işyeriniz çalışıyorsa sayılır.',
    },
    ...(sample
      ? [
          {
            path: sample,
            target: '.process',
            menu: 'Başvurularım',
            title: 'Başvurunun aşaması',
            text: 'Her başvurunun sayfasında hangi adımda olduğu üstte görünür: başvuru, ön kontrol, komisyon, staj bürosu, staj ve defter.',
          },
          {
            path: sample,
            target: 'main .two-col > .card:nth-child(2)',
            menu: 'Başvurularım',
            title: 'Belgeler',
            text: 'EK-1 ve EK-3 gibi belgeleri buradan yükler, sonra ön kontrole gönderirsiniz. Staj bitince defterinizi de bu sayfadan yüklersiniz; son gün, bitişten sonraki ilk 31 Ekim.',
          },
        ]
      : []),
    {
      path: '/evrak',
      target: 'main .evrak-group',
      menu: 'Evrak',
      title: 'Staj evrakı',
      text: 'Hangi formun ne zaman gerektiği ve nereden indirileceği burada. Eski şablonla doldurulan form geri çevrilir, bu yüzden önce buraya bakın.',
    },
    ...tail,
  ];
}

function staff(user: User, sample: string | null): TourStep[] {
  const commission = user.role === 'komisyon';
  const bureau = user.role === 'staj_burosu';
  const steps: (TourStep | false)[] = [
    menu(commission ? 'Başvurudan arşive kadar bütün komisyon sayfaları burada.' : 'Size açık olan sayfalar burada.'),
    user.isAdmin && {
      path: '/yonetim',
      target: 'main .admin-users',
      menu: 'Yönetim',
      title: 'Yönetim',
      text: 'Akademisyenleri "Davet et" ile e-postayla çağırır, hesapları düzenler ve kapatırsınız; öğrenciler kendileri kaydolur. "Parola bağlantısı", e-posta ulaşmazsa elden ileteceğiniz bağlantıyı üretir. Bu sayfayı yalnız siz görürsünüz.',
    },
    {
      path: '/basvurular',
      target: 'main .page-head select',
      menu: 'Başvurular',
      title: 'Başvuruları süzün',
      text: 'Liste seçtiğiniz duruma göre gelir. Hepsini görmek için "Tümü"nü seçin, ayrıntı için stajın adına basın.',
    },
    {
      path: '/basvurular',
      target: '.export-bar',
      menu: 'Başvurular',
      title: 'Dışa aktarma',
      text: commission
        ? 'Excel ve CSV yalnız seçili durumdaki başvuruları indirir. Google Sheets aktarımı taslak dışındaki bütün başvuruları yazar.'
        : 'Excel ve CSV yalnız seçili durumdaki başvuruları indirir.',
    },
    !!sample && {
      path: sample,
      target: '.process',
      menu: 'Başvurular',
      title: 'Başvurunun sayfası',
      text: commission
        ? 'Belgeler, ön kontrol sonucu ve geçmiş bu sayfadadır. Başvuru komisyona düşünce onay, düzeltme ve ret düğmeleri de burada çıkar. Ön kontrol karar vermez, karar sizindir.'
        : 'Belgeler, ön kontrol sonucu ve geçmiş bu sayfadadır. Üstteki çizgi başvurunun hangi adımda olduğunu gösterir.',
    },
    !bureau && {
      path: '/defterler',
      target: LIST,
      menu: 'Defterler',
      title: 'Staj defterleri',
      text: commission
        ? 'Yüklenen defterler özet ve uyarılarıyla burada bekler. Öğrencinin adına basıp kabul edilen gün sayısına siz karar verirsiniz.'
        : 'Yüklenen defterler özet ve uyarılarıyla burada listelenir. Kabul edilen gün sayısına komisyon karar verir.',
    },
    commission && {
      path: '/gonderimler',
      target: FIRST_CARD,
      menu: 'Staj bürosu',
      title: 'Staj bürosuna gönderim',
      text: 'Onayladığınız başvurular burada birikir. Seçtikleriniz tek e-postayla gider: EK-3 listesi ve onaylı EK-1 formları ekte olur.',
    },
    bureau && {
      path: '/gonderimler',
      target: LIST,
      menu: 'Staj bürosu',
      title: 'Gelen gönderimler',
      text: 'Komisyonun ilettiği listeler burada. İmzaladığınız EK-1 formunu öğrencinin başvuru sayfasından yüklersiniz.',
    },
    commission && {
      path: '/takvim',
      target: 'main .page-head .actions',
      menu: 'Takvim',
      title: 'Akademik takvim',
      text: '"Takvimi şimdi çek" yeni eğitim yılının tarihlerini okur ve başvuru pencerelerini hesaplar. Siz onaylamadan öğrencilere uygulanmaz.',
    },
    {
      path: '/arsiv',
      target: 'main .filters',
      menu: 'Arşiv',
      title: 'Staj arşivi',
      text: 'Onaylanan stajların defter kararı, kabul edilen günü ve sicil fişi burada. Yıla, duruma ya da ada göre arayın.',
    },
    commission && {
      path: '/ornek-belgeler',
      target: FIRST_CARD,
      menu: 'Örnek belgeler',
      title: 'Örnek belgeler',
      text: 'Yüklediğiniz belgeden kişisel bilgiler ayıklanır, yalnız sahte örneği saklanır. Sistemi denemek için kullanılır.',
    },
    {
      path: '/evrak',
      target: 'main .evrak-group',
      menu: 'Evrak',
      title: 'Staj evrakı',
      text: 'Öğrencilerin kullandığı formlar, ne zaman gerektikleri ve indirme bağlantıları burada.',
    },
    ...tail,
  ];
  return steps.filter((s): s is TourStep => !!s);
}

/** Kişinin rolüne göre adımlar. sample: gösterilecek bir başvurunun adresi; hiç başvuru yoksa o adımlar atlanır. */
export const tourSteps = (user: User, sample: string | null) => (user.role === 'ogrenci' ? student(sample) : staff(user, sample));
