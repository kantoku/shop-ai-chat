// 電話番号・メールアドレス・URL の見つけ方（伏せるときも、資料に無いかを見るときも、この1つを使う）

/** 全角の英数字と記号だけを半角に（お客さんの「？」などほかの字は変えない） */
const halfWidth = (t: string) => t.replace(/[０-９Ａ-Ｚａ-ｚ＋－＠．＿／：（）]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

const SEP = '[\\s\\-ー－−‐()（）.]*';
// 0 か +81 で始まり、区切りの字をはさんで数字が続くもの（0 のあと9〜10けた）。
// 0 から始まるときだけ拾う（前の数字を巻き込まない）。+81 のときは 0 が無くてよい
const PHONE = new RegExp(`(?:\\+81${SEP}\\(?0?|(?<![\\d])\\(?0)(?:${SEP}\\d){9,10}(?!\\d)`, 'g');
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
// 終わりはよく使うものに限る（Mr.Smith のような文を URL と見ない）
const URL = /https?:\/\/[^\s"'<>）)」]+|(?<![@\w.-])(?:[a-z0-9-]+\.)+(?:com|jp|net|org|shop|me|ee|io|ly|app|info|xyz|site|online|link|biz|co|tv|cc|top|store|page|dev)\b(?:\/[^\s"'<>）)」]*)?/gi;

/** 電話番号を数字だけの形に（+81 は 0 に） */
function phoneDigits(m: string): string | null {
  let d = m.replace(/\D/g, '');
  if (m.trim().startsWith('+81')) d = '0' + d.slice(2);
  return d.length >= 10 && d.length <= 11 && d.startsWith('0') ? d : null;
}

/** お客さんが書いた電話番号・メールアドレスを伏せる */
export function maskPersonal(text: string): string {
  return halfWidth(text)
    .replace(EMAIL, '［メール］')
    .replace(PHONE, (m) => (phoneDigits(m) ? '［電話］' : m));
}

/** 文の中の電話番号（数字だけの形）と URL（小文字）を拾う */
export function findContacts(text: string): string[] {
  const t = halfWidth(text.normalize('NFKC')).replace(EMAIL, ' ');
  const phones = [...t.matchAll(PHONE)].map((m) => phoneDigits(m[0])).filter((d): d is string => Boolean(d));
  const urls = [...t.matchAll(URL)].map((m) => m[0].toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''));
  return [...phones, ...urls];
}

/** 資料（とよくある質問）に無い電話番号・URL が text に入っていれば、それを返す */
export function foreignContacts(text: string, allowedText: string): string[] {
  const allowed = new Set(findContacts(allowedText));
  return findContacts(text).filter((c) => !allowed.has(c));
}
