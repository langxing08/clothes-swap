"use client";
// The contact form: the visitor's email, an optional name, a subject and the
// message, posted to this site's own Worker (POST /api/_site/contact), which
// stores it in D1. The status line answers every press: invalid fields, the
// rate limit, a storage failure, or the stored confirmation. Its words come
// from lib/ui-strings as props — this component never imports site-config.
import { useState, type FormEvent } from "react";

import type { UiStrings } from "../../lib/ui-strings";

export function ContactForm({ strings }: { strings: UiStrings["contact"] }) {
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim();
    const message = String(data.get("message") ?? "").trim();
    if (!email || !email.includes("@") || !message) {
      setStatus(strings.invalid);
      return;
    }
    setSending(true);
    setStatus(strings.sending);
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          message,
          name: String(data.get("name") ?? "").trim(),
          subject: String(data.get("subject") ?? ""),
          hp: String(data.get("hp") ?? ""),
          path: typeof location === "undefined" ? "/contact/" : location.pathname,
        }),
      });
      if (response.ok) {
        setStatus(strings.stored);
        form.reset();
      } else if (response.status === 429) {
        setStatus(strings.rateLimited);
      } else if (response.status === 400) {
        setStatus(strings.invalid);
      } else {
        setStatus(strings.error);
      }
    } catch {
      setStatus(strings.error);
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="cs-form" data-shipsite-contact onSubmit={onSubmit} noValidate>
      <label>
        {strings.nameLabel}
        <input type="text" name="name" placeholder={strings.namePlaceholder} autoComplete="name" />
      </label>
      <label>
        {strings.emailLabel}
        <input type="email" name="email" placeholder={strings.emailPlaceholder} autoComplete="email" required />
      </label>
      <label>
        {strings.subjectLabel}
        <select className="cs-select" name="subject" defaultValue="">
          <option value="">{strings.subjectPlaceholder}</option>
          {strings.subjectOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <label>
        {strings.messageLabel}
        <textarea name="message" placeholder={strings.messagePlaceholder} rows={5} required />
      </label>
      <input className="cs-hp" type="text" name="hp" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      <button className="ss-primary" type="submit" disabled={sending} aria-busy={sending || undefined}>
        {sending ? strings.sending : strings.submit}
      </button>
      <p data-shipsite-status role="status" aria-live="polite">
        {status}
      </p>
    </form>
  );
}
