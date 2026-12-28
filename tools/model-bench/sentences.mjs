/**
 * The same eight everyday sentences in the four languages of the app, so one set
 * scores both what a model hears and what it translates.
 */
export const SENTENCES = {
  en: [
    'The pharmacy is on the left, next to the bank.',
    'Could you tell me when the next bus to the central station leaves?',
    'Please be careful, there are three steps in front of you.',
    'I would like a glass of water without ice, please.',
    'The meeting was moved to Thursday morning.',
    'My brother works as a doctor in a large hospital.',
    'We are going to present our new project at the conference tomorrow.',
    'Is there a quiet place where we can sit and talk for a while?',
  ],
  de: [
    'Die Apotheke ist links, neben der Bank.',
    'Können Sie mir sagen, wann der nächste Bus zum Hauptbahnhof fährt?',
    'Bitte seien Sie vorsichtig, vor Ihnen sind drei Stufen.',
    'Ich hätte gern ein Glas Wasser ohne Eis, bitte.',
    'Das Treffen wurde auf Donnerstagmorgen verschoben.',
    'Mein Bruder arbeitet als Arzt in einem großen Krankenhaus.',
    'Wir werden morgen auf der Konferenz unser neues Projekt vorstellen.',
    'Gibt es einen ruhigen Ort, wo wir uns eine Weile setzen und reden können?',
  ],
  ar: [
    'الصيدلية على اليسار، بجانب البنك.',
    'هل يمكنك أن تخبرني متى تغادر الحافلة التالية إلى المحطة المركزية؟',
    'من فضلك انتبه، هناك ثلاث درجات أمامك.',
    'أريد كوب ماء بدون ثلج من فضلك.',
    'تم تأجيل الاجتماع إلى صباح يوم الخميس.',
    'يعمل أخي طبيبا في مستشفى كبير.',
    'سنقدم مشروعنا الجديد غدا في المؤتمر.',
    'هل يوجد مكان هادئ نجلس فيه ونتحدث لبعض الوقت؟',
  ],
  tr: [
    'Eczane solda, bankanın yanında.',
    'Merkez istasyona giden bir sonraki otobüsün ne zaman kalkacağını söyleyebilir misiniz?',
    'Lütfen dikkatli olun, önünüzde üç basamak var.',
    'Bir bardak buzsuz su istiyorum, lütfen.',
    'Toplantı perşembe sabahına ertelendi.',
    'Kardeşim büyük bir hastanede doktor olarak çalışıyor.',
    'Yarın konferansta yeni projemizi sunacağız.',
    'Oturup biraz konuşabileceğimiz sakin bir yer var mı?',
  ],
};

/** macOS voices that speak each language, for the synthesized speech. */
export const VOICES = {
  en: 'Samantha',
  de: 'Anna',
  ar: 'Majed',
  tr: 'Yelda',
};
