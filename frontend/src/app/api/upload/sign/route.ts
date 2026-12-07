import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/security/adminGuard';
import crypto from 'crypto';

const FOLDER_MAP = {
  lectures: 'unistudy/lectures',
  past_papers: 'unistudy_past_papers',
} as const;

export async function POST(req: NextRequest) {
  try {
    const authResult = await requireAuth();
    if (authResult.error) return authResult.error;

    const body = await req.json().catch(() => ({})) as { folder?: string };
    const folderKey = body?.folder === 'past_papers' ? 'past_papers' : 'lectures';
    const folder = FOLDER_MAP[folderKey];

    const cloudName =
      process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME ||
      process.env.CLOUDINARY_CLOUD_NAME ||
      'dtauhhlve';
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;

    if (!cloudName || !apiKey || !apiSecret) {
      return NextResponse.json({
        signed: false,
        cloudName: cloudName || '',
        uploadPreset: process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET || '',
        folder,
      });
    }

    const timestamp = Math.floor(Date.now() / 1000);

    // Cloudinary signature formula: sort parameters alphabetically, serialize, append apiSecret, hash with SHA-1
    const paramsToSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

    return NextResponse.json({
      signed: true,
      signature,
      timestamp,
      apiKey,
      cloudName,
      folder,
    });
  } catch (error: any) {
    console.error('Upload signing error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
