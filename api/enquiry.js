/* Contact form endpoint for ascdev.tech.
   Sends each enquiry to a HighLevel (GHL) workflow ("Website enquiry: save contact and SMS consent")
   through its Inbound Webhook. The workflow creates the contact, tags the SMS opt-ins and saves
   the consent record: which boxes were ticked, the exact wording shown, the time, IP and browser.
   That record is the proof of SMS consent that carriers ask for.

   GHL_WEBHOOK_URL in Vercel overrides the webhook address below.
   If GHL can't be reached it answers 503 and the page falls back to WhatsApp,
   so no enquiry is lost. */

const WEBHOOK = process.env.GHL_WEBHOOK_URL ||
  "https://services.leadconnectorhq.com/hooks/xHSrcSyMSTETMUPlKa1B/webhook-trigger/164ab75d-9686-44d6-b3a4-7c78a3c49ead"

const TEXT = {
  agreement: "I agree to be contacted by ASC Development about my enquiry by phone and email, and I accept the Privacy Policy and Terms of Use.",
  sms: "Yes, I agree to receive SMS text messages from ASC Development about my enquiry at the phone number above, such as replies to my enquiry, missed-call follow-ups and appointment reminders. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help.",
  mkt: "Yes, I agree to receive marketing SMS text messages from ASC Development at the phone number above, such as offers and news about our services. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help."
}
const DIALS = ["+44", "+1", "+49", "+33", "+971"]

const clean = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max || 200)

function e164(dial, raw) {
  let digits = String(raw || "").replace(/[^\d+]/g, "")
  if (!digits) return ""
  if (digits.startsWith("+")) return "+" + digits.slice(1).replace(/\D/g, "")
  if (digits.startsWith("00")) return "+" + digits.slice(2)
  if (dial !== "+1") digits = digits.replace(/^0+/, "")
  return dial + digits
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ ok: false }) }

  let b = req.body
  if (typeof b === "string") { try { b = JSON.parse(b) } catch (e) { b = {} } }
  b = b || {}

  if (clean(b.website)) return res.status(200).json({ ok: true }) // honeypot: bots fill the hidden field

  const name = clean(b.name, 80), email = clean(b.email, 120), location = clean(b.location, 120)
  const dial = DIALS.includes(b.dial) ? b.dial : "+44"
  const phone = e164(dial, clean(b.phone, 40))
  const sms = b.smsConsent === true, mkt = b.smsMarketing === true
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !location || b.agreement !== true) {
    return res.status(400).json({ ok: false, error: "Please fill in the required fields." })
  }
  if ((sms || mkt) && !phone) return res.status(400).json({ ok: false, error: "Add a mobile number to receive text messages." })

  const when = new Date().toISOString()
  const ip = clean(String(req.headers["x-forwarded-for"] || "").split(",")[0], 60)
  const ua = clean(req.headers["user-agent"], 300)
  const tags = ["website-enquiry", "contact-consent"]
  if (sms) tags.push("sms-enquiry-optin")
  if (mkt) tags.push("sms-marketing-optin")

  const consent = [
    "Website enquiry, ascdev.tech/contact",
    "Submitted: " + when + " (UTC)",
    "IP: " + (ip || "unknown"),
    "Browser: " + (ua || "unknown"),
    "",
    "Name: " + name,
    "Email: " + email,
    "Phone: " + (phone || "not given"),
    "Location: " + location,
    "Needs: " + (clean(b.projectType, 60) || "not given"),
    "About the business: " + (clean(b.message, 2000) || "not given"),
    "",
    "CONSENT RECORD (exact wording shown on the form)",
    "[ticked] " + TEXT.agreement,
    "[" + (sms ? "ticked" : "not ticked") + "] " + TEXT.sms,
    "[" + (mkt ? "ticked" : "not ticked") + "] " + TEXT.mkt
  ].join("\n")

  try {
    const r = await fetch(WEBHOOK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        first_name: name, email, phone, location,
        project_type: clean(b.projectType, 60), message: clean(b.message, 2000),
        sms_enquiry_optin: sms ? "yes" : "no", sms_marketing_optin: mkt ? "yes" : "no",
        tags: tags.join(","), consent_record: consent,
        submitted_at: when, ip, user_agent: ua, source: "ascdev.tech contact form"
      })
    })
    if (!r.ok) throw new Error("GHL webhook " + r.status + " " + (await r.text()).slice(0, 300))
    return res.status(200).json({ ok: true })
  } catch (err) {
    console.error(err.message)
    return res.status(503).json({ ok: false, fallback: true })
  }
}
