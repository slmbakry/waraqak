"use client";
// Two-step verification for admins: the code asked at sign-in, the page that
// turns it on, and the reminder on the admin's home. The database enforces it
// too: is_admin() is false until a session with a second factor passes it.
import Link from "next/link";
import { useState } from "react";
import { sb } from "@/lib/supabase";
import { fmtDate } from "@/lib/format";
import { useLoad, useSession } from "./session";
import { Head, Icon, LoadError, Loading } from "./ui";

type New = { id: string; qr: string; secret: string; uri: string };

async function devices() {
  const { data, error } = await sb.auth.mfa.listFactors();
  if (error) throw error;
  return data;
}

// The library hands the square over as raw SVG text, where a "#" would cut the address short.
const picture = (raw: string) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(raw.slice(raw.indexOf(",<") + 1));

// Arabic and Persian digits typed on the phone keyboard count as the same numbers.
const digits = (v: string) => v
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
  .replace(/\D/g, "").slice(0, 6);

function CodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="field"><label htmlFor="code">الرمز المكون من ٦ أرقام</label>
      <input id="code" className="ltr" inputMode="numeric" autoComplete="one-time-code" required value={value} onChange={(e) => onChange(digits(e.target.value))} /></div>
  );
}

export function SecondStep() {
  const { toast } = useSession();
  const { data, error } = useLoad(devices, []);
  const [pick, setPick] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  if (error) return <LoadError />;
  if (!data) return <Loading />;
  const list = data.totp;
  const id = pick || list[0]?.id;
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || code.length !== 6) return toast("اكتب الأرقام الستة كاملة", true);
    setBusy(true);
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: id, code });
    setBusy(false);
    if (error) { setCode(""); toast("الرمز غير صحيح أو انتهت مدته. اكتب الرمز الظاهر الآن.", true); }
  };
  return (
    <section className="panel auth">
      <span className="eyebrow">الخطوة الثانية</span>
      <h1 style={{ fontSize: 24 }}>اكتب رمز التحقق</h1>
      <p>افتح تطبيق المصادقة على هاتفك، واكتب الرمز الظاهر أمام اسم المنصة.</p>
      <form className="stack" onSubmit={go}>
        {list.length > 1 && (
          <div className="field"><label htmlFor="dev">الجهاز</label>
            <select id="dev" value={id} onChange={(e) => setPick(e.target.value)}>{list.map((f) => <option key={f.id} value={f.id}>{f.friendly_name || "جهاز"}</option>)}</select></div>
        )}
        <CodeField value={code} onChange={setCode} />
        <button className="btn primary" type="submit" disabled={busy}>تأكيد</button>
      </form>
      <button className="linkish" type="button" onClick={() => sb.auth.signOut({ scope: "local" })}>الخروج من الحساب</button>
    </section>
  );
}

export function SecurityPage() {
  const { toast } = useSession();
  const { data, error, reload } = useLoad(devices, []);
  const [name, setName] = useState("هاتفي");
  const [fresh, setFresh] = useState<New | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<string | null>(null);

  const head = (
    <Head eyebrow="حساب المدير" title="التحقق بخطوتين">
      <p>بعد كلمة المرور، يُطلب رمز من تطبيق على هاتفك. فلا تكفي كلمة المرور وحدها لدخول حسابك.</p>
    </Head>
  );
  if (error) return <>{head}<LoadError /></>;
  if (!data) return <>{head}<Loading /></>;
  const on = data.totp;

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = name.trim() || "هاتفي";
    if (on.some((f) => f.friendly_name === label)) return toast("يوجد جهاز بهذا الاسم، اختر اسمًا آخر", true);
    setBusy(true);
    // An attempt left unfinished keeps its name, so it is cleared first.
    for (const f of data.all.filter((f) => f.status === "unverified")) await sb.auth.mfa.unenroll({ factorId: f.id });
    const { data: made, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: label, issuer: "Waraqak" });
    setBusy(false);
    if (error) return toast("تعذّر بدء التفعيل، حاول مرة أخرى", true);
    setCode("");
    setFresh({ id: made.id, qr: picture(made.totp.qr_code), secret: made.totp.secret, uri: made.totp.uri });
  };
  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fresh || code.length !== 6) return toast("اكتب الأرقام الستة كاملة", true);
    setBusy(true);
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: fresh.id, code });
    setBusy(false);
    if (error) { setCode(""); return toast("الرمز غير صحيح أو انتهت مدته. اكتب الرمز الظاهر الآن.", true); }
    setFresh(null);
    toast("تم تفعيل الجهاز");
    reload();
  };
  const remove = async (id: string) => {
    setBusy(true);
    const { error } = await sb.auth.mfa.unenroll({ factorId: id });
    if (!error) await sb.auth.refreshSession();
    setBusy(false); setAsk(null);
    if (error) return toast("تعذّر حذف الجهاز، حاول مرة أخرى", true);
    toast("تم حذف الجهاز");
    reload();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(fresh!.secret); toast("تم نسخ المفتاح"); }
    catch { toast("تعذّر النسخ، انسخه يدويًا", true); }
  };

  return (
    <>
      {head}
      <section className="panel">
        <div className="row between"><h2>الأجهزة المفعّلة</h2><span className={"chip " + (on.length ? "ok" : "warn")}>{on.length ? "مفعّل" : "غير مفعّل"}</span></div>
        {!on.length && <p className="note">لا يوجد جهاز بعد. حسابك محمي بكلمة المرور وحدها.</p>}
        {on.map((f) => (
          <div key={f.id} className="row between">
            <span><b>{f.friendly_name || "جهاز"}</b> <small className="note">منذ {fmtDate(f.created_at)}</small></span>
            {ask === f.id ? (
              <span className="row">
                <button className="btn small" type="button" disabled={busy} onClick={() => remove(f.id)}>{on.length === 1 ? "نعم، أوقف التحقق" : "نعم، احذفه"}</button>
                <button className="linkish" type="button" onClick={() => setAsk(null)}>تراجع</button>
              </span>
            ) : <button className="linkish" type="button" onClick={() => setAsk(f.id)}>حذف</button>}
          </div>
        ))}
        {on.length === 1 && <p className="note">أضف جهازًا ثانيًا احتياطيًا. إذا ضاع هاتفك الوحيد، فلن تستطيع الدخول.</p>}
      </section>

      {!fresh ? (
        <section className="panel">
          <h2>{on.length ? "إضافة جهاز احتياطي" : "تفعيل التحقق"}</h2>
          <p className="note">ستحتاج إلى تطبيق مصادقة على هاتفك، من تطبيقات جوجل أو مايكروسوفت أو غيرهما.</p>
          <form className="stack" onSubmit={start}>
            <div className="field"><label htmlFor="dn">اسم الجهاز</label><input id="dn" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></div>
            <button className="btn primary" type="submit" disabled={busy}>ابدأ</button>
          </form>
        </section>
      ) : (
        <section className="panel">
          <h2>اربط تطبيق المصادقة</h2>
          <p>من الهاتف نفسه: اضغط الزر التالي، أو انسخ المفتاح وأضفه في التطبيق.</p>
          <div className="row"><a className="btn" href={fresh.uri}>افتح تطبيق المصادقة</a><button className="btn" type="button" onClick={copy}>انسخ المفتاح</button></div>
          <p className="ltr mfa-key">{fresh.secret}</p>
          <p>من جهاز آخر: صوّر هذا المربع بالتطبيق.</p>
          <img className="mfa-qr" src={fresh.qr} alt="مربع الربط بتطبيق المصادقة" width={200} height={200} />
          <form className="stack" onSubmit={confirm}>
            <CodeField value={code} onChange={setCode} />
            <button className="btn primary" type="submit" disabled={busy}>تأكيد التفعيل</button>
          </form>
          <button className="linkish" type="button" onClick={() => setFresh(null)}>إلغاء</button>
        </section>
      )}
    </>
  );
}

export function TwoStepNudge() {
  const { data } = useLoad(devices, []);
  if (!data || data.totp.length) return null;
  return (
    <section className="panel unsure">
      <div className="row between"><span className="row"><Icon name="shield" /> <b>حسابك محمي بكلمة المرور وحدها</b></span><Link className="btn small" href="/admin/security">فعّل التحقق بخطوتين</Link></div>
    </section>
  );
}
