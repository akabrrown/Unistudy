import Link from "next/link";
import { MarketingNavbar } from "@/components/layout/MarketingNavbar";
import { MarketingFooter } from "@/components/layout/MarketingFooter";
import { Mail, Phone, Clock, ArrowRight, MessageCircleQuestion, CreditCard, FileText, ShieldCheck } from "lucide-react";

export const metadata = {
  title: "Support | UniStudy",
  description: "Get help with UniStudy passes, MoMo top-ups, lecture uploads, and past paper requests.",
};

const faqs = [
  {
    q: "What are free passes, and when do credits get used?",
    a: "Every student gets 8 free passes every 6 hours. UniStudy uses your free passes first. Paid credits are only used when your free passes run out, and they never expire.",
  },
  {
    q: "I paid with MoMo but my credits did not show up. What should I do?",
    a: "Most top-ups confirm within a few minutes. If your balance has not updated after 10 minutes, send us your MoMo transaction reference and the email on your account. We will trace and credit it.",
  },
  {
    q: "Which file types can I upload for lecture slides?",
    a: "You can upload PDF, PPTX, and clear photos of lecture slides or handwritten notes. For best results, use readable scans and include the course code in the lecture title.",
  },
  {
    q: "Can I request a past paper that is missing?",
    a: "Yes. Send the course code, year, semester, and exam type (midsem/end-of-semester). We prioritise papers that students request most.",
  },
  {
    q: "Does UniStudy write my assignment for me?",
    a: "No. UniStudy is built for revision and understanding. It explains slides, helps you practise past questions, and gives feedback on drafts, but it does not replace your own work.",
  },
];

export default function SupportPage() {
  return (
    <div className="min-h-[100dvh] bg-[#F8F9FD] dark:bg-[#040416] transition-colors">
      <MarketingNavbar />
      <main id="main-content" className="max-w-6xl mx-auto px-6 sm:px-8 pb-16 md:pb-24 space-y-12">
        <div className="min-h-[calc(100svh-5rem)] flex items-center py-8">
        <div className="grid lg:grid-cols-2 gap-10 items-center w-full">
          <div className="space-y-5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#00004E] dark:text-[#D89A06] border-l-2 border-[#D89A06] pl-3 anim-fade-up anim-delay-1">
              Student Helpdesk
            </div>
            <h1 className="text-4xl md:text-6xl font-normal tracking-tight text-[#00004E] dark:text-white text-balance anim-fade-up anim-delay-2">
              Real help from real people.
            </h1>
            <p className="text-base md:text-lg text-[#4B526B] dark:text-[#A3A8C2] leading-relaxed max-w-xl anim-fade-up anim-delay-3">
              Need help with passes, top-ups, uploads, or past papers? We are here.
            </p>
          </div>
          <div className="relative overflow-hidden rounded-3xl border border-[#D89A06]/20 shadow-xl min-h-[420px] lg:min-h-[72svh] anim-image-reveal anim-delay-2">
            <img
              src="/images/marketing/support-team.jpg"
              alt="People working together and supporting each other"
              className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 hover:scale-[1.02]"
              loading="eager"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#00004E]/55 via-transparent to-transparent" />
          </div>
        </div>
        </div>
        <div className="grid lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7 space-y-4">
            <h2 className="text-xl font-semibold text-[#00004E] dark:text-white tracking-tight">Common questions</h2>
            <div className="space-y-3">
              {faqs.map((item) => (
                <details key={item.q} className="group rounded-2xl border border-border/80 bg-white dark:bg-[#0A0A28] p-5 shadow-2xs">
                  <summary className="cursor-pointer list-none flex items-start justify-between gap-4 text-sm font-semibold text-[#00004E] dark:text-white">
                    <span>{item.q}</span>
                    <span className="mt-0.5 text-[#D89A06] shrink-0 group-open:rotate-45 transition-transform text-lg leading-none">+</span>
                  </summary>
                  <p className="mt-3 text-sm text-[#4B526B] dark:text-[#A3A8C2] leading-relaxed pr-6">{item.a}</p>
                </details>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-2xl border border-border/80 bg-white dark:bg-[#0A0A28] p-6 shadow-2xs space-y-4">
              <div className="flex items-center gap-2 text-[#00004E] dark:text-white">
                <MessageCircleQuestion className="w-5 h-5 text-[#D89A06]" />
                <h2 className="text-base font-semibold">Contact the helpdesk</h2>
              </div>
              <div className="space-y-3 text-sm">
                <a href="mailto:unistudy.ai@gmail.com" className="flex items-center gap-3 text-[#3A4363] dark:text-[#A3A8C2] hover:text-[#00004E] dark:hover:text-white transition-colors">
                  <Mail className="w-4 h-4 text-[#D89A06] shrink-0" />
                  <span>unistudy.ai@gmail.com</span>
                </a>
                <a href="tel:+233592722997" className="flex items-center gap-3 text-[#3A4363] dark:text-[#A3A8C2] hover:text-[#00004E] dark:hover:text-white transition-colors">
                  <Phone className="w-4 h-4 text-[#D89A06] shrink-0" />
                  <span className="font-mono tabular-nums">+233 59 272 2997</span>
                </a>
                <div className="flex items-center gap-3 text-[#3A4363] dark:text-[#A3A8C2]">
                  <Clock className="w-4 h-4 text-[#D89A06] shrink-0" />
                  <span>Usually replies within 4 hours on weekdays</span>
                </div>
              </div>
              <Link href="/contact" className="inline-flex items-center gap-2 bg-[#00004E] text-white dark:bg-[#D89A06] dark:text-[#00004E] px-5 py-3 rounded-xl text-sm font-semibold hover:opacity-95 transition-opacity">
                <span>Send a message</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            <div className="rounded-2xl border border-border/80 bg-[#F8F9FD] dark:bg-white/[0.03] p-5 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">When you message us, include</p>
              <ul className="space-y-2 text-sm text-[#4B526B] dark:text-[#A3A8C2]">
                <li className="flex gap-2"><FileText className="w-4 h-4 text-[#D89A06] shrink-0 mt-0.5" /><span>Course code and topic (for past paper or slide issues)</span></li>
                <li className="flex gap-2"><CreditCard className="w-4 h-4 text-[#D89A06] shrink-0 mt-0.5" /><span>MoMo reference number (for payment issues)</span></li>
                <li className="flex gap-2"><ShieldCheck className="w-4 h-4 text-[#D89A06] shrink-0 mt-0.5" /><span>The email address on your UniStudy account</span></li>
              </ul>
            </div>
          </div>
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
