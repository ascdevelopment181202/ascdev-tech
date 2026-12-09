/* Contact form endpoint for ascdev.tech.
   Saves each enquiry as a contact in ASC's HighLevel (GHL) sub-account and records
   which boxes were ticked, with the exact wording shown, the time, IP and browser.
   That record is the proof of SMS consent that carriers ask for.

   Needs one environment variable in Vercel:
     GHL_TOKEN        Private Integration token from GHL (Settings > Private Integrations),
                      with the contacts.write scope.
   Optional:
     GHL_LOCATION_ID  defaults to the ASC Development sub-account.

   If GHL_TOKEN is missing or GHL errors, it answers 503 and the page falls back to WhatsApp,
   so no enquiry is lost. */

const LOCATION_ID = process.env.GHL_LOCATION_ID || "xHSrcSyMSTETMUPlKa1B"
const API = "https://services.leadconnectorhq.com"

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

async function ghl(path, body, token) {
  const r = await fetch(API + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, Version: "2021-07-28", "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body)
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error("GHL " + path + " " + r.status + " " + JSON.stringify(data).slice(0, 300))
  return data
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

  const token = process.env.GHL_TOKEN
  if (!token) return res.status(503).json({ ok: false, fallback: true })

  const when = new Date().toISOString()
  const ip = clean(String(req.headers["x-forwarded-for"] || "").split(",")[0], 60)
  const ua = clean(req.headers["user-agent"], 300)
  const tags = ["website-enquiry", "contact-consent"]
  if (sms) tags.push("sms-enquiry-optin")
  if (mkt) tags.push("sms-marketing-optin")

  try {
    const up = await ghl("/contacts/upsert", {
      locationId: LOCATION_ID, firstName: name, email, ...(phone ? { phone } : {}),
      source: "ascdev.tech contact form", tags
    }, token)
    const id = up && up.contact && up.contact.id
    if (id) {
      const note = [
        "Website enquiry, ascdev.tech/contact",
        "Submitted: " + when + " (UTC)",
        "IP: " + (ip || "unknown"),
        "Browser: " + (ua || "unknown"),
        "",
        "Name: " + name,
        "Email: " + email,
        "Phone: " + (phone || "not given"),
        "Location: " + location,
        b.projectType ? "Needs: " + clean(b.projectType, 60) : "",
        b.message ? "About the business: " + clean(b.message, 2000) : "",
        "",
        "CONSENT RECORD (exact wording shown on the form)",
        "[ticked] " + TEXT.agreement,
        "[" + (sms ? "ticked" : "not ticked") + "] " + TEXT.sms,
        "[" + (mkt ? "ticked" : "not ticked") + "] " + TEXT.mkt
      ].filter((l) => l !== false).join("\n")
      await ghl("/contacts/" + encodeURIComponent(id) + "/notes", { body: note }, token)
    }
    return res.status(200).json({ ok: true })
  } catch (err) {
    console.error(err.message)
    return res.status(503).json({ ok: false, fallback: true })
  }
}
