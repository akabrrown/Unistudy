import type { ElementType } from 'react';
import {
  LayoutDashboard, BrainCircuit, BookOpen, CalendarDays, Camera, FileText, LineChart,
  Accessibility, CreditCard, PlaySquare, User as UserIcon, Award, Calculator, Plus,
  Archive, Upload, Clock, Pin, Compass, Target, Timer, Search, Shield, Users, Settings, Gift,
  Activity, ShieldAlert, Cpu, Mail, UserPlus, Building, Globe, LifeBuoy, CloudDownload, MessageSquare, Radio,
} from 'lucide-react';

export type AppRole = 'student' | 'admin';

export interface NavSubItem { label: string; href: string; icon: ElementType; keywords?: string[]; }
export interface NavItem {
  id: string; label: string; href: string; icon: ElementType;
  keywords?: string[]; subItems?: NavSubItem[];
  dock?: boolean; dockPrimary?: boolean; mobile?: boolean;
}
export interface NavSection { title: string; items: NavItem[]; }

export const STUDENT_NAV_SECTIONS: NavSection[] = [
  { title: 'Workspace', items: [
    { id:'dashboard', label:'Dashboard', href:'/dashboard', icon:LayoutDashboard, dock:true, mobile:true, keywords:['home','overview'] },
    { id:'chat', label:'Study Tutor', href:'/dashboard/chat', icon:BrainCircuit, dock:true, dockPrimary:true, mobile:true, keywords:['ai','tutor','chat'] },
    { id:'focus', label:'Deep Focus', href:'/dashboard/focus', icon:Timer, mobile:true, keywords:['focus','timer','pomodoro'] },
  ]},
  { title: 'Academics', items: [
    { id:'courses', label:'Courses & Slides', href:'/dashboard/courses', icon:BookOpen, dock:true, mobile:true, keywords:['courses','slides','lectures'], subItems:[
      { label:'Active Courses', href:'/dashboard/courses', icon:BookOpen },
      { label:'Exam Areas', href:'/dashboard/exam-areas', icon:Target },
      { label:'Lecture Decks', href:'/dashboard/lectures', icon:Clock },
      { label:'UniLecture Live', href:'/dashboard/lectures', icon:Radio, keywords:['live','listen','audio','narration','professor uni'] },
      { label:'New Course', href:'/dashboard/courses?action=new', icon:Plus },
      { label:'Archived Courses', href:'/dashboard/courses?tab=archived', icon:Archive },
    ]},
    { id:'past-papers', label:'Past Exam Papers', href:'/dashboard/past-papers', icon:Award, dock:true, mobile:true, keywords:['past papers','exam','questions'], subItems:[
      { label:'Question Archive', href:'/dashboard/past-papers', icon:FileText },
      { label:'Exam Areas', href:'/dashboard/exam-areas', icon:Target },
      { label:'Upload Paper', href:'/dashboard/past-papers?action=upload', icon:Upload },
    ]},
    { id:'calendar', label:'Timetable & Calendar', href:'/dashboard/calendar', icon:CalendarDays, mobile:true, keywords:['calendar','timetable'], subItems:[
      { label:'Monthly Calendar', href:'/dashboard/calendar?view=calendar', icon:CalendarDays },
      { label:'Weekly Timetable', href:'/dashboard/calendar?view=timetable', icon:Clock },
      { label:'Add Deadline', href:'/dashboard/calendar?action=add', icon:Plus },
    ]},
    { id:'calculator', label:'Math & Graph Studio', href:'/dashboard/calculator', icon:Calculator, mobile:true, keywords:['math','calculator','graph'], subItems:[
      { label:'Step-by-Step Solver', href:'/dashboard/calculator?tab=solver', icon:Calculator },
      { label:'Coordinate Plotter', href:'/dashboard/calculator?tab=graph', icon:Compass },
    ]},
    { id:'scanner', label:'Notes Scanner', href:'/dashboard/scanner', icon:Camera, mobile:true, keywords:['scan','notes','ocr'] },
    { id:'essay', label:'Essay Grader', href:'/dashboard/essay-grader', icon:FileText, mobile:true, keywords:['essay','grade'] },
    { id:'youtube', label:'YouTube Study', href:'/dashboard/youtube', icon:PlaySquare, mobile:true, keywords:['youtube','video'], subItems:[
      { label:'Discover Lectures', href:'/dashboard/youtube', icon:Search },
      { label:'Pinned Library', href:'/dashboard/youtube/pinned', icon:Pin },
    ]},
    { id:'analytics', label:'Study Analytics', href: '/dashboard/analytics', icon:LineChart, mobile:true, keywords:['analytics','progress'] },
  ]},
  { title: 'Account', items: [
    { id:'profile', label:'Academic Profile', href:'/dashboard/settings/profile', icon:UserIcon, mobile:true, keywords:['profile','account'] },
    { id:'accessibility', label:'Accessibility', href:'/dashboard/settings/accessibility', icon:Accessibility, mobile:true, keywords:['accessibility'] },
    { id:'billing', label:'Passes & Billing', href:'/dashboard/settings/billing', icon:CreditCard, mobile:true, keywords:['billing','credits','passes'] },
    { id:'redeem-token', label:'Redeem Token', href:'/dashboard/settings/redeem-token', icon:Gift, keywords:['token','credit'] },
    { id:'help', label:'Help & Tutorials', href:'/dashboard/help', icon:LifeBuoy, mobile:true, keywords:['help','tutorial','guide','faq','onboarding','support'] },
  ]},
];

export const ADMIN_PORTAL_ITEM: NavItem = { id:'admin-portal', label:'Admin Portal', href:'/admin', icon:Shield, keywords:['admin'] };

export const ADMIN_NAV_GROUPS = [
  { title: 'Analytics & Users', items: [
    { id:'admin-overview', label:'Overview', href:'/admin', icon:LayoutDashboard },
    { id:'admin-users', label:'User Directory', href:'/admin/users', icon:Users },
    { id:'admin-subscriptions', label:'Subscriptions & MoMo', href:'/admin/subscriptions', icon:CreditCard },
  ]},
  { title: 'Academics & CMS', items: [
    { id:'admin-cms', label:'Public Site CMS', href:'/admin/cms', icon:Globe },
    { id:'admin-courses', label:'Course Registry', href:'/admin/courses', icon:BookOpen },
    { id:'admin-content', label:'Content Moderation', href:'/admin/content', icon:ShieldAlert },
    { id:'admin-past-papers-sync', label:'Past Questions Sync', href:'/admin/past-papers-sync', icon:CloudDownload },
    { id:'admin-live-lecture', label:'UniLecture Live', href:'/admin/live-lecture', icon:Radio },
    { id:'admin-institutions', label:'UPSA Faculties', href:'/admin/institution-counts', icon:Building },
  ]},
  { title: 'Operations', items: [
    { id:'admin-support', label:'Support Desk', href:'/admin/support', icon:LifeBuoy },
    { id:'admin-onboarding', label:'Onboarding & Help', href:'/admin/onboarding', icon:Compass },
    { id:'admin-ai', label:'AI Infrastructure', href:'/admin/ai-infrastructure', icon:Cpu },
    { id:'admin-diagnostics', label:'System & Keys Health', href:'/admin/diagnostics', icon:Activity },
    { id:'admin-announcements', label:'Announcements', href:'/admin/announcements', icon:Mail },
    { id:'admin-reviews', label:'Student Reviews', href:'/admin/reviews', icon:MessageSquare },
    { id:'admin-referrals', label:'Referrals', href:'/admin/referrals', icon:UserPlus },
    { id:'admin-audit', label:'Audit Logs', href:'/admin/audit', icon:Activity },
    { id:'admin-settings', label:'Platform Settings', href:'/admin/settings', icon:Settings },
  ]},
{ title: 'Tokens', items: [
  { id:'admin-tokens', label:'Token Management', href:'/admin/tokens', icon:Shield },
] },
] as const;

export function flattenStudentNav(sections: NavSection[] = STUDENT_NAV_SECTIONS): NavItem[] {
  return sections.flatMap((s) => s.items);
}
export function getStudentDockConfig() {
  const flat = flattenStudentNav();
  const primary = flat.find((i) => i.dockPrimary) ?? flat.find((i) => i.id === 'chat')!;
  const slots = ['dashboard','courses','past-papers'].map((id)=>flat.find((i)=>i.id===id)).filter(Boolean) as NavItem[];
  return { primary, slots };
}
