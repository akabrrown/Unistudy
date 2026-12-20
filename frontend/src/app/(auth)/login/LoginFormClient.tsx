'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { login } from '../actions';
import { AuthSubmitButton } from '../components/AuthSubmitButton';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';
import { AlertCircle, Lock, Mail } from 'lucide-react';

const EMAIL_KEY = 'unistudy:draft:login:email:v1';

export function LoginFormClient({ error }: { error?: string }) {
  const [email, setEmail] = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(EMAIL_KEY);
      if (saved) setEmail(saved);
    } catch {}
  }, []);

  useEffect(() => {
    try {
      if (email) localStorage.setItem(EMAIL_KEY, email);
      else localStorage.removeItem(EMAIL_KEY);
    } catch {}
  }, [email]);

  return (
    <div className="space-y-6">
      <div className="space-y-1.5 text-left">
        <h2 className="text-2xl sm:text-3xl font-normal tracking-tight text-foreground">
          Sign In to UniStudy
        </h2>
        <p className="text-sm text-muted-foreground leading-relaxed">
          Enter your university email and password to continue studying.
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-3 p-3.5 text-xs sm:text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-xl animate-in fade-in slide-in-from-top-1 duration-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-destructive" />
          <span className="leading-snug font-medium">{error}</span>
        </div>
      )}

      <form
        ref={formRef}
        action={async (formData) => {
          // persist email before server action navigation; never persist password
          try { localStorage.setItem(EMAIL_KEY, String(formData.get('email') || '')); } catch {}
          await login(formData);
        }}
        className="space-y-4"
      >
        <div className="space-y-2">
          <Label htmlFor="email" className="text-xs font-semibold text-foreground">
            Student / University Email
          </Label>
          <div className="relative">
            <Input
              id="email"
              name="email"
              type="email"
              placeholder="student@upsamail.edu.gh"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="pl-10 h-11 rounded-xl bg-background border-border/80 focus:border-[#D89A06] focus:ring-2 focus:ring-[#D89A06]/20 transition-all text-sm"
            />
            <Mail className="w-4 h-4 text-muted-foreground absolute left-3.5 top-3.5 pointer-events-none" />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password" className="text-xs font-semibold text-foreground">
              Password
            </Label>
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-[#00004E] dark:text-[#D89A06] hover:underline transition-colors"
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <PasswordInput
              id="password"
              name="password"
              required
              autoComplete="current-password"
              className="pl-10 h-11 rounded-xl bg-background border-border/80 focus:border-[#D89A06] focus:ring-2 focus:ring-[#D89A06]/20 transition-all text-sm"
            />
            <Lock className="w-4 h-4 text-muted-foreground absolute left-3.5 top-3.5 pointer-events-none" />
          </div>
        </div>

        <AuthSubmitButton loadingText="Signing in...">
          Sign In
        </AuthSubmitButton>
      </form>

      <div className="pt-4 border-t border-border/50 text-center">
        <p className="text-xs sm:text-sm text-muted-foreground">
          New to UniStudy?{' '}
          <Link
            href="/signup"
            className="font-bold text-[#00004E] dark:text-[#D89A06] hover:underline transition-colors"
          >
            Create Account
          </Link>
        </p>
      </div>
    </div>
  );
}
