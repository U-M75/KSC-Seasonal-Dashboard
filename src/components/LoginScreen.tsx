'use client';

import React, { useRef, useState } from 'react';
import { AuthenticatedSeasonalUser } from '@/lib/permissions';

interface LoginScreenProps {
  onLoginSuccess: (user: AuthenticatedSeasonalUser) => void;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function LoginScreen({ onLoginSuccess }: LoginScreenProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [email, setEmail] = useState('');
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [activeIndex, setActiveIndex] = useState(0);
  const [firstName, setFirstName] = useState('there');
  const [challengeToken, setChallengeToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const otpCode = digits.join('');

  async function handleRequestOtp(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail) {
      setError('Please enter your username or work email.');
      return;
    }
    if (!EMAIL_REGEX.test(cleanEmail)) {
      setError('Please enter a valid work email address.');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanEmail }),
      });
      const json = await res.json();
      if (res.ok && json.ok && json.challengeToken) {
        setChallengeToken(json.challengeToken);
        setFirstName(
          json.firstName || (json.name ? String(json.name).split(/\s+/)[0] : '') || 'there'
        );
        setDigits(['', '', '', '', '', '']);
        setActiveIndex(0);
        setStep(2);
        setTimeout(() => inputRefs.current[0]?.focus(), 40);
      } else {
        setError(json.error || 'Failed to send Slack verification code. Please try again.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection error. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function verifyDigits(codeStr: string) {
    if (!codeStr || codeStr.length !== 6 || loading) return;

    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          code: codeStr,
          challengeToken,
        }),
      });
      const json = await res.json();
      if (res.ok && json.ok && json.user) {
        onLoginSuccess(json.user);
      } else {
        setError(json.error || 'Invalid or expired code. Please try again or request a new one.');
        setDigits(['', '', '', '', '', '']);
        setActiveIndex(0);
        setTimeout(() => inputRefs.current[0]?.focus(), 30);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification error. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (otpCode.length !== 6) {
      setError('Please enter all 6 digits from your Slack DM.');
      return;
    }
    await verifyDigits(otpCode);
  }

  function handleDigitChange(idx: number, rawValue: string) {
    const cleaned = rawValue.replace(/\D/g, '');
    setError('');

    if (cleaned.length > 1) {
      const slice = cleaned.slice(0, 6).split('');
      const next = ['', '', '', '', '', ''];
      slice.forEach((d, i) => {
        next[i] = d;
      });
      setDigits(next);
      const focusIdx = Math.min(slice.length, 5);
      setActiveIndex(focusIdx);
      inputRefs.current[focusIdx]?.focus();
      if (slice.length === 6) {
        void verifyDigits(next.join(''));
      }
      return;
    }

    const next = [...digits];
    next[idx] = cleaned;
    setDigits(next);

    if (cleaned && idx < 5) {
      setActiveIndex(idx + 1);
      inputRefs.current[idx + 1]?.focus();
    }

    const joined = next.join('');
    if (cleaned && joined.length === 6) {
      void verifyDigits(joined);
    }
  }

  function handleDigitKeyDown(idx: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace') {
      if (digits[idx]) {
        const next = [...digits];
        next[idx] = '';
        setDigits(next);
      } else if (idx > 0) {
        const next = [...digits];
        next[idx - 1] = '';
        setDigits(next);
        setActiveIndex(idx - 1);
        inputRefs.current[idx - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      setActiveIndex(idx - 1);
      inputRefs.current[idx - 1]?.focus();
    } else if (e.key === 'ArrowRight' && idx < 5) {
      setActiveIndex(idx + 1);
      inputRefs.current[idx + 1]?.focus();
    }
  }

  function handleDigitPaste(e: React.ClipboardEvent<HTMLDivElement>) {
    e.preventDefault();
    const pasted = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    const next = ['', '', '', '', '', ''];
    pasted.split('').forEach((d, i) => {
      next[i] = d;
    });
    setDigits(next);
    const focusIdx = Math.min(pasted.length, 5);
    setActiveIndex(focusIdx);
    inputRefs.current[focusIdx]?.focus();
    if (pasted.length === 6) {
      void verifyDigits(next.join(''));
    }
  }

  function handleChangeEmail() {
    setStep(1);
    setDigits(['', '', '', '', '', '']);
    setError('');
  }

  return (
    <div
      className="flex min-h-screen items-center justify-center p-6"
      style={{
        background: 'linear-gradient(135deg, #EAF7FA 0%, #FFFFFF 52%, #FDEEF4 100%)',
      }}
    >
      <div
        className="w-full max-w-[440px] rounded-[20px] border bg-white px-9 py-10 text-center"
        style={{
          borderColor: '#F3E8EC',
          boxShadow: '0 20px 50px rgba(74, 53, 37, 0.08)',
        }}
      >
        <img
          src="/ksc-logo.png"
          alt="Kawaii Slime Company"
          className="mx-auto mb-3 block h-auto max-h-[76px] w-[210px] object-contain"
        />

        <h1 className="m-0 mb-1.5 text-[22px] font-extrabold" style={{ color: '#4A3525' }}>
          KSC Seasonal Operations Hub
        </h1>
        <p className="font-nunito m-0 mb-6 text-[13px] font-semibold" style={{ color: '#7E6B60' }}>
          Seasonal Archives · Campaigns · Readiness
        </p>

        {error && (
          <div
            className="mb-4 rounded-[10px] border px-3 py-2.5 text-left text-xs font-bold"
            style={{
              background: '#FFF1F3',
              borderColor: '#F2B8C6',
              color: '#C24156',
            }}
          >
            {error}
          </div>
        )}

        {step === 1 && (
          <form onSubmit={handleRequestOtp} className="text-left">
            <label
              htmlFor="seasonal-login-email"
              className="mb-2 block text-[13px] font-bold"
              style={{ color: '#4A3525' }}
            >
              Username or work email
            </label>
            <input
              id="seasonal-login-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError('');
              }}
              placeholder="name@kawaiislimecompany.com"
              autoFocus
              required
              className="font-nunito w-full rounded-[10px] border-[1.5px] bg-white px-3.5 py-3 text-sm font-semibold outline-none transition focus:border-[#F48FB1] focus:ring-2 focus:ring-[#F48FB1]/25"
              style={{
                borderColor: '#F2B8C6',
                color: '#4A3525',
              }}
            />

            <button
              type="submit"
              disabled={loading}
              className="mt-3.5 w-full rounded-[10px] bg-[#F48FB1] py-3.5 text-sm font-extrabold text-white transition hover:bg-[#EC709B] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? 'Sending code...' : 'Send me a code on Slack'}
            </button>

            <p className="mt-4 text-center text-[11px] leading-relaxed" style={{ color: '#8C7E76' }}>
              Only people on the access list can sign in. Codes expire after 10 minutes.
            </p>
          </form>
        )}

        {step === 2 && (
          <form onSubmit={handleVerifyOtp} className="text-center">
            <p className="m-0 mb-1 text-[13.5px] leading-relaxed" style={{ color: '#4A3525' }}>
              Hi {firstName}! We sent a 6-digit code to your Slack DMs from{' '}
              <strong className="font-extrabold">KSC Seasonal Operations Hub</strong>.
            </p>

            <div
              className="my-5 flex items-center justify-center gap-3.5 sm:gap-3.5"
              onPaste={handleDigitPaste}
            >
              <div className="flex gap-1.5 sm:gap-2">
                {[0, 1, 2].map((idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={digits[idx]}
                    onFocus={() => setActiveIndex(idx)}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                    aria-label={`Verification digit ${idx + 1}`}
                    disabled={loading}
                    className="h-12 w-10 rounded-[12px] bg-white text-center text-lg font-extrabold outline-none transition sm:h-[54px] sm:w-[46px] sm:text-xl"
                    style={{
                      border: activeIndex === idx ? '2px solid #F48FB1' : '1.5px solid #F2B8C6',
                      boxShadow:
                        activeIndex === idx ? '0 0 0 3px rgba(244, 143, 177, 0.22)' : 'none',
                      color: '#4A3525',
                    }}
                  />
                ))}
              </div>
              <div className="flex gap-1.5 sm:gap-2">
                {[3, 4, 5].map((idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={digits[idx]}
                    onFocus={() => setActiveIndex(idx)}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                    aria-label={`Verification digit ${idx + 1}`}
                    disabled={loading}
                    className="h-12 w-10 rounded-[12px] bg-white text-center text-lg font-extrabold outline-none transition sm:h-[54px] sm:w-[46px] sm:text-xl"
                    style={{
                      border: activeIndex === idx ? '2px solid #F48FB1' : '1.5px solid #F2B8C6',
                      boxShadow:
                        activeIndex === idx ? '0 0 0 3px rgba(244, 143, 177, 0.22)' : 'none',
                      color: '#4A3525',
                    }}
                  />
                ))}
              </div>
            </div>

            {otpCode.length === 6 && (
              <button
                type="submit"
                disabled={loading}
                className="mb-3.5 w-full rounded-[10px] bg-[#F48FB1] py-3.5 text-sm font-extrabold text-white transition hover:bg-[#EC709B] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? 'Verifying...' : 'Verify & Sign In'}
              </button>
            )}

            <div className="mb-4 flex items-center justify-center gap-2.5 text-[13px] font-bold text-[#38BDF8]">
              <button
                type="button"
                onClick={() => handleRequestOtp()}
                disabled={loading}
                className="border-0 bg-transparent p-0 font-bold text-[#29B6F6] hover:text-[#0284C7] hover:underline"
              >
                Send a new code
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleChangeEmail}
                disabled={loading}
                className="border-0 bg-transparent p-0 font-bold text-[#29B6F6] hover:text-[#0284C7] hover:underline"
              >
                Not you?
              </button>
            </div>

            <p className="m-0 text-center text-[11px] leading-relaxed" style={{ color: '#8C7E76' }}>
              Only people on the access list can sign in. Codes expire after 10 minutes.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
