'use client';

import { useEffect, useState } from 'react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { toast } from 'sonner';

type HelpArticle = { id?: string; slug: string; category: string; title: string; body: string; role: string; sort_order: number; published: boolean };
type ChecklistItem = { id?: string; item_key: string; role: string; title: string; description: string; href: string; sort_order: number; enabled: boolean };

const emptyArticle: HelpArticle = { slug:'', category:'Getting Started', title:'', body:'', role:'student', sort_order:0, published:true };
const emptyChecklist: ChecklistItem = { item_key:'', role:'student', title:'', description:'', href:'/dashboard', sort_order:0, enabled:true };

export default function AdminOnboardingPage() {
  const [articles, setArticles] = useState<HelpArticle[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [articleForm, setArticleForm] = useState<HelpArticle>(emptyArticle);
  const [checklistForm, setChecklistForm] = useState<ChecklistItem>(emptyChecklist);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/onboarding', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load onboarding content');
      setArticles(json.articles || []);
      setChecklist(json.checklist || []);
    } catch (e: any) {
      toast.error(e.message || 'Failed to load onboarding content');
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const saveArticle = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving('article');
    try {
      const res = await fetch('/api/admin/onboarding', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ type:'article', ...articleForm }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save article');
      toast.success('Help article saved');
      setArticleForm(emptyArticle);
      await load();
    } catch (e: any) { toast.error(e.message || 'Failed to save article'); }
    finally { setSaving(null); }
  };

  const saveChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving('checklist');
    try {
      const res = await fetch('/api/admin/onboarding', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ type:'checklist', ...checklistForm }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save checklist item');
      toast.success('Checklist item saved');
      setChecklistForm(emptyChecklist);
      await load();
    } catch (e: any) { toast.error(e.message || 'Failed to save checklist item'); }
    finally { setSaving(null); }
  };

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Onboarding & Help"
        subtitle="Manage help-center articles and onboarding checklist items shown to users. Changes apply without code edits."
      />

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card className="p-5 border-border/80 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">Help article</h2>
            <p className="text-xs text-muted-foreground">Create or update an article (same slug updates existing).</p>
          </div>
          <form onSubmit={saveArticle} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Input placeholder="slug (e.g. getting-started)" value={articleForm.slug} onChange={e=>setArticleForm(v=>({...v, slug:e.target.value}))} required />
              <Input placeholder="Category" value={articleForm.category} onChange={e=>setArticleForm(v=>({...v, category:e.target.value}))} required />
            </div>
            <Input placeholder="Title" value={articleForm.title} onChange={e=>setArticleForm(v=>({...v, title:e.target.value}))} required />
            <div className="grid grid-cols-3 gap-3">
              <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={articleForm.role} onChange={e=>setArticleForm(v=>({...v, role:e.target.value}))}>
                <option value="student">student</option><option value="admin">admin</option><option value="all">all</option>
              </select>
              <Input type="number" placeholder="Sort order" value={articleForm.sort_order} onChange={e=>setArticleForm(v=>({...v, sort_order:Number(e.target.value||0)}))} />
              <label className="flex items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={articleForm.published} onChange={e=>setArticleForm(v=>({...v, published:e.target.checked}))} /> Published</label>
            </div>
            <Textarea placeholder="Body (plain text, line breaks supported)" value={articleForm.body} onChange={e=>setArticleForm(v=>({...v, body:e.target.value}))} className="min-h-[160px]" required />
            <Button type="submit" disabled={saving==='article'} className="bg-[#00004E] text-white hover:bg-[#000038] dark:bg-[#D89A06] dark:text-[#00004E] cursor-pointer">{saving==='article'?'Saving...':'Save article'}</Button>
          </form>
        </Card>

        <Card className="p-5 border-border/80 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">Checklist item</h2>
            <p className="text-xs text-muted-foreground">Create or update an onboarding checklist item (same key updates existing).</p>
          </div>
          <form onSubmit={saveChecklist} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Input placeholder="item_key (e.g. create_course)" value={checklistForm.item_key} onChange={e=>setChecklistForm(v=>({...v, item_key:e.target.value}))} required />
              <Input placeholder="Href (e.g. /dashboard/courses)" value={checklistForm.href} onChange={e=>setChecklistForm(v=>({...v, href:e.target.value}))} required />
            </div>
            <Input placeholder="Title" value={checklistForm.title} onChange={e=>setChecklistForm(v=>({...v, title:e.target.value}))} required />
            <Input placeholder="Description" value={checklistForm.description} onChange={e=>setChecklistForm(v=>({...v, description:e.target.value}))} required />
            <div className="grid grid-cols-3 gap-3">
              <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={checklistForm.role} onChange={e=>setChecklistForm(v=>({...v, role:e.target.value}))}>
                <option value="student">student</option><option value="admin">admin</option><option value="all">all</option>
              </select>
              <Input type="number" placeholder="Sort order" value={checklistForm.sort_order} onChange={e=>setChecklistForm(v=>({...v, sort_order:Number(e.target.value||0)}))} />
              <label className="flex items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={checklistForm.enabled} onChange={e=>setChecklistForm(v=>({...v, enabled:e.target.checked}))} /> Enabled</label>
            </div>
            <Button type="submit" disabled={saving==='checklist'} className="bg-[#00004E] text-white hover:bg-[#000038] dark:bg-[#D89A06] dark:text-[#00004E] cursor-pointer">{saving==='checklist'?'Saving...':'Save checklist item'}</Button>
          </form>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card className="p-5 border-border/80">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-foreground">Existing help articles</h2>
            <Button variant="outline" size="sm" onClick={() => void load()} className="cursor-pointer">Refresh</Button>
          </div>
          {loading ? <p className="text-sm text-muted-foreground">Loading...</p> : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
              {articles.map((a) => (
                <button key={a.id || a.slug} type="button" onClick={() => setArticleForm({ slug:a.slug, category:a.category, title:a.title, body:a.body, role:a.role, sort_order:a.sort_order||0, published:a.published !== false })} className="w-full text-left rounded-xl border border-border/70 p-3 hover:bg-muted/30 cursor-pointer">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-foreground truncate">{a.title}</p>
                    <span className="text-[10px] font-mono text-muted-foreground">{a.role}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1">{a.category} ? /{a.slug}</p>
                </button>
              ))}
              {articles.length === 0 && <p className="text-sm text-muted-foreground">No articles found. Save one to create it.</p>}
            </div>
          )}
        </Card>

        <Card className="p-5 border-border/80">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-foreground">Existing checklist items</h2>
          </div>
          {loading ? <p className="text-sm text-muted-foreground">Loading...</p> : (
            <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
              {checklist.map((it) => (
                <button key={it.id || it.item_key} type="button" onClick={() => setChecklistForm({ item_key:it.item_key, role:it.role, title:it.title, description:it.description, href:it.href, sort_order:it.sort_order||0, enabled:it.enabled !== false })} className="w-full text-left rounded-xl border border-border/70 p-3 hover:bg-muted/30 cursor-pointer">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-foreground truncate">{it.title}</p>
                    <span className="text-[10px] font-mono text-muted-foreground">{it.item_key}</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1">{it.href}</p>
                </button>
              ))}
              {checklist.length === 0 && <p className="text-sm text-muted-foreground">No checklist items found. Save one to create it.</p>}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
