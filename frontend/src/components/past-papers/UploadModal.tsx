'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { createClient } from '@/lib/supabase/client'
import { apiFetch } from '@/lib/api/client'
import { extractErrorMessage } from '@/lib/utils'
import { Loader2, UploadCloud, Trash2, CheckCircle2, XCircle, BookOpen, PlusCircle } from 'lucide-react'
import axios from 'axios'

interface CourseOption {
  id: string
  course_code: string
  title: string
  colour?: string
}

interface FileUploadData {
  id: string
  file: File
  courseId: string // course UUID or 'new'
  courseCode: string
  courseName: string
  year: string
  examType: 'end-semester' | 'mid-semester' | 'resit'
  progress: number
  status: 'idle' | 'uploading' | 'success' | 'error'
  error?: string
}

interface UploadModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: () => void
  preselectedCourseId?: string | null
}

export function UploadModal({ isOpen, onClose, onSuccess, preselectedCourseId }: UploadModalProps) {
  const [filesData, setFilesData] = useState<FileUploadData[]>([])
  const [courses, setCourses] = useState<CourseOption[]>([])
  const [loadingCourses, setLoadingCourses] = useState(false)
  const [copyrightAttested, setCopyrightAttested] = useState(false)
  const supabase = createClient()

  // Fetch courses when modal is opened
  useEffect(() => {
    if (isOpen) {
      loadCourses()
    }
  }, [isOpen])

  const loadCourses = async () => {
    setLoadingCourses(true)
    try {
      const data = await apiFetch('/courses')
      if (Array.isArray(data)) {
        setCourses(data)
      }
    } catch (e) {
      console.error('Failed to load courses for upload modal', e)
    } finally {
      setLoadingCourses(false)
    }
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return

    // Find default course if preselected or first existing
    const defaultCourse = preselectedCourseId 
      ? courses.find(c => c.id === preselectedCourseId) 
      : (courses.length > 0 ? courses[0] : null)

    const newFiles: FileUploadData[] = Array.from(e.target.files).map(f => ({
      id: Math.random().toString(36).substring(7),
      file: f,
      courseId: defaultCourse ? defaultCourse.id : (courses.length > 0 ? courses[0].id : 'new'),
      courseCode: defaultCourse ? defaultCourse.course_code : '',
      courseName: defaultCourse ? defaultCourse.title : '',
      year: new Date().getFullYear().toString(),
      examType: 'end-semester',
      progress: 0,
      status: 'idle' as const
    }))

    setFilesData(prev => [...prev, ...newFiles])
    e.target.value = ''
  }

  const removeFile = (id: string) => {
    setFilesData(prev => prev.filter(f => f.id !== id))
  }

  const updateFileData = (id: string, updates: Partial<FileUploadData>) => {
    setFilesData(prev => prev.map(f => {
      if (f.id !== id) return f
      const updated = { ...f, ...updates }

      // If courseId changed to an existing course, sync code & title
      if (updates.courseId && updates.courseId !== 'new') {
        const found = courses.find(c => c.id === updates.courseId)
        if (found) {
          updated.courseCode = found.course_code
          updated.courseName = found.title
        }
      }

      return updated
    }))
  }

  const handleUploadAll = async () => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return

    let anySuccess = false

    for (const fData of filesData) {
      if (fData.status === 'success' || fData.status === 'uploading') continue
      
      if (!fData.courseCode.trim() || !fData.courseName.trim()) {
        updateFileData(fData.id, { status: 'error', error: 'Please select or enter course code and name' })
        continue
      }

      updateFileData(fData.id, { status: 'uploading', progress: 0, error: undefined })

      try {
        const courseCodeNormalized = fData.courseCode.trim().toUpperCase()
        const courseNameTrimmed = fData.courseName.trim()

        // 1. Attempt direct browser-to-Cloudinary upload first to bypass Vercel's 4.5MB serverless body limit (413)
        let directFileUrl: string | null = null
        try {
          const signRes = await fetch('/api/upload/sign', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ folder: 'past_papers' }),
          })
          const signedData = signRes.ok ? await signRes.json().catch(() => null) : null
          const cloudName =
            signedData?.cloudName ||
            process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME ||
            ''
          const uploadPreset =
            signedData?.uploadPreset ||
            process.env.NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET ||
            ''

          if (cloudName && (signedData?.signed || uploadPreset)) {
            const cloudForm = new FormData()
            cloudForm.append('file', fData.file)
            if (signedData?.signed) {
              cloudForm.append('api_key', signedData.apiKey)
              cloudForm.append('timestamp', String(signedData.timestamp))
              cloudForm.append('signature', signedData.signature)
              cloudForm.append('folder', signedData.folder)
            } else if (uploadPreset) {
              cloudForm.append('upload_preset', uploadPreset)
              cloudForm.append('folder', signedData?.folder || 'unistudy_past_papers')
            }

            const resourcePath =
              fData.file.size <= 9.5 * 1024 * 1024 ? 'image' : 'raw'
            const cloudRes = await axios.post(
              `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/${resourcePath}/upload`,
              cloudForm,
              {
                onUploadProgress: (progressEvent) => {
                  if (progressEvent.total) {
                    const pct = Math.min(
                      85,
                      Math.round((progressEvent.loaded * 85) / progressEvent.total)
                    )
                    updateFileData(fData.id, { progress: pct })
                  }
                },
              }
            )
            if (cloudRes.data?.secure_url) {
              directFileUrl = cloudRes.data.secure_url
            }
          }
        } catch (cloudErr) {
          console.warn('[UploadModal] Direct cloud upload notice:', cloudErr)
        }

        if (directFileUrl) {
          updateFileData(fData.id, { progress: 90 })
          await axios.post(
            '/api/past-papers/upload',
            {
              fileUrl: directFileUrl,
              mimeType: fData.file.type || 'application/pdf',
              courseId: fData.courseId && fData.courseId !== 'new' ? fData.courseId : undefined,
              courseCode: courseCodeNormalized,
              courseName: courseNameTrimmed,
              year: fData.year,
              examType: fData.examType,
            },
            {
              headers: {
                Authorization: `Bearer ${session.access_token}`,
              },
            }
          )
        } else {
          if (fData.file.size > 4.2 * 1024 * 1024) {
            throw new Error(
              `File is ${(fData.file.size / (1024 * 1024)).toFixed(1)} MB and direct cloud upload is unavailable right now. Please retry or upload a PDF under 4 MB.`
            )
          }
          const formData = new FormData()
          formData.append('file', fData.file)
          if (fData.courseId && fData.courseId !== 'new') {
            formData.append('courseId', fData.courseId)
          }
          formData.append('courseCode', courseCodeNormalized)
          formData.append('courseName', courseNameTrimmed)
          formData.append('year', fData.year)
          formData.append('examType', fData.examType)

          await axios.post('/api/past-papers/upload', formData, {
            headers: {
              Authorization: `Bearer ${session.access_token}`,
            },
            onUploadProgress: (progressEvent) => {
              if (progressEvent.total) {
                const percentCompleted = Math.round((progressEvent.loaded * 100) / progressEvent.total)
                updateFileData(fData.id, { progress: percentCompleted })
              }
            },
          })
        }

        updateFileData(fData.id, { status: 'success', progress: 100 })
        anySuccess = true
      } catch (err: any) {
        const status = err?.response?.status
        const fallbackMsg =
          status === 413
            ? 'PDF exceeds the 4.5 MB server limit. Please retry so direct cloud upload handles it.'
            : 'Upload failed'
        updateFileData(fData.id, {
          status: 'error',
          error: extractErrorMessage(
            err?.response?.data?.details ?? err?.response?.data?.error ?? err,
            fallbackMsg
          ),
        })
      }
    }

    if (anySuccess) {
      onSuccess()
    }
  }

  const isUploading = filesData.some(f => f.status === 'uploading')
  const allSuccess = filesData.length > 0 && filesData.every(f => f.status === 'success')

  const handleClose = () => {
    setFilesData([])
    setCopyrightAttested(false)
    onClose()
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && handleClose()}>
      <DialogContent className="sm:max-w-[700px] max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-primary" />
            Upload to Past Question Bank
          </DialogTitle>
          <DialogDescription>
            Attach past exam papers to your course question banks. Questions will be automatically extracted and indexed for AI practice.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto pr-2 py-4 space-y-6">
          {filesData.map((fData, index) => {
            const isCustomCourse = fData.courseId === 'new' || courses.length === 0;

            return (
              <div key={fData.id} className="p-4 border border-border rounded-xl bg-card shadow-xs space-y-4 relative">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm line-clamp-1 flex-1 pr-4">
                    {index + 1}. {fData.file.name}
                  </span>
                  {fData.status === 'idle' && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      onClick={() => removeFile(fData.id)}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                  {fData.status === 'success' && (
                    <span className="flex items-center gap-1.5 text-xs font-medium text-green-500">
                      <CheckCircle2 className="w-4 h-4" /> Ready
                    </span>
                  )}
                  {fData.status === 'error' && (
                    <span className="flex items-center gap-1.5 text-xs font-medium text-destructive">
                      <XCircle className="w-4 h-4" /> Failed
                    </span>
                  )}
                  {fData.status === 'uploading' && (
                    <span className="flex items-center gap-1.5 text-xs font-medium text-primary">
                      <Loader2 className="w-4 h-4 animate-spin" /> Processing OCR...
                    </span>
                  )}
                </div>

                {/* Course Selection */}
                <div className="space-y-3">
                  <div className="grid gap-1.5">
                    <Label className="text-xs font-semibold text-muted-foreground">Course Question Bank</Label>
                    <Select
                      value={fData.courseId}
                      onValueChange={(val) => updateFileData(fData.id, { courseId: val || 'new' })}
                      disabled={fData.status === 'success' || fData.status === 'uploading'}
                    >
                      <SelectTrigger className="w-full h-9 bg-background">
                        <SelectValue placeholder="Select course bank...">
                          {(val: string) => {
                            if (!val) return 'Select course bank...'
                            if (val === 'new') return '+ Create New Course Bank'
                            const matched = courses.find((c) => c.id === val)
                            if (matched) {
                              return matched.course_code
                                ? `${matched.course_code} – ${matched.title}`
                                : matched.title
                            }
                            if (fData.courseCode || fData.courseName) {
                              return [fData.courseCode, fData.courseName].filter(Boolean).join(' – ')
                            }
                            return loadingCourses ? 'Loading course bank...' : 'Select course bank...'
                          }}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {courses.map((course) => (
                          <SelectItem key={course.id} value={course.id}>
                            <span className="font-medium">{course.course_code}</span> – {course.title}
                          </SelectItem>
                        ))}
                        <SelectItem value="new" className="text-primary font-medium">
                          <span className="flex items-center gap-1.5">
                            <PlusCircle className="w-3.5 h-3.5" /> + Create New Course Bank
                          </span>
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Manual entry if 'new' course is selected */}
                  {isCustomCourse && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-muted/30 rounded-lg border border-border/60">
                      <div className="grid gap-1.5">
                        <Label className="text-xs">Course Code</Label>
                        <Input
                          value={fData.courseCode}
                          onChange={(e) => updateFileData(fData.id, { courseCode: e.target.value.toUpperCase() })}
                          placeholder="e.g. CS101"
                          disabled={fData.status === 'success' || fData.status === 'uploading'}
                        />
                      </div>
                      <div className="grid gap-1.5">
                        <Label className="text-xs">Course Name / Title</Label>
                        <Input
                          value={fData.courseName}
                          onChange={(e) => updateFileData(fData.id, { courseName: e.target.value })}
                          placeholder="e.g. Intro to Computer Science"
                          disabled={fData.status === 'success' || fData.status === 'uploading'}
                        />
                      </div>
                      <p className="text-[11px] text-muted-foreground sm:col-span-2">
                        This course will automatically be added to your Courses list and Question Bank.
                      </p>
                    </div>
                  )}

                  {/* Exam details: Year and Exam Type */}
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div className="grid gap-1.5">
                      <Label className="text-xs">Exam Year</Label>
                      <Input
                        type="number"
                        min="2000"
                        max="2100"
                        value={fData.year}
                        onChange={(e) => updateFileData(fData.id, { year: e.target.value })}
                        disabled={fData.status === 'success' || fData.status === 'uploading'}
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs">Exam Type</Label>
                      <Select
                        value={fData.examType}
                        onValueChange={(val: any) => updateFileData(fData.id, { examType: val })}
                        disabled={fData.status === 'success' || fData.status === 'uploading'}
                      >
                        <SelectTrigger className="w-full h-9 bg-background">
                          <SelectValue placeholder="Exam Type">
                            {(val: string) => {
                              if (val === 'mid-semester') return 'Mid-Semester'
                              if (val === 'resit') return 'Resit Exam'
                              if (val === 'end-semester') return 'Final (End-Semester)'
                              return 'Exam Type'
                            }}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="end-semester">Final (End-Semester)</SelectItem>
                          <SelectItem value="mid-semester">Mid-Semester</SelectItem>
                          <SelectItem value="resit">Resit Exam</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>

                {fData.error && <p className="text-xs text-destructive font-medium">{fData.error}</p>}

                {fData.status === 'uploading' && (
                  <div className="w-full bg-secondary rounded-full h-1.5 mt-2 overflow-hidden">
                    <div
                      className="bg-primary h-1.5 transition-all duration-300 ease-out"
                      style={{ width: `${fData.progress}%` }}
                    />
                  </div>
                )}
              </div>
            )
          })}

          {/* Add file dropzone */}
          <div className="border-2 border-dashed border-border rounded-xl p-6 flex flex-col items-center justify-center bg-muted/10 relative group hover:bg-muted/30 transition-colors cursor-pointer">
            <UploadCloud className="w-8 h-8 text-muted-foreground mb-2 group-hover:text-primary transition-colors" />
            <span className="text-sm text-foreground font-medium">Click or drag to add past exam PDFs or page photos</span>
            <span className="text-xs text-muted-foreground mt-0.5">Supports typed PDFs, scanned PDFs, and photographed exam pages</span>
            <input
              type="file"
              multiple
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              onChange={handleFileSelect}
              disabled={isUploading}
            />
          </div>
          {!allSuccess && filesData.length > 0 && (
            <label className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-muted/20 p-3 text-xs text-muted-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={copyrightAttested}
                onChange={(e) => setCopyrightAttested(e.target.checked)}
                disabled={isUploading}
                className="mt-0.5 h-4 w-4 rounded border-border accent-[#00004E] dark:accent-[#D89A06] cursor-pointer shrink-0"
              />
              <span className="leading-relaxed">
                I confirm I hold lawful access to study these past papers and that they are not confidential, leaked, or active exam papers under our{' '}
                <Link href="/academic-integrity" target="_blank" className="font-semibold text-foreground underline hover:text-[#D89A06]">
                  Academic Integrity Policy
                </Link>{' '}
                and{' '}
                <Link href="/dmca" target="_blank" className="font-semibold text-foreground underline hover:text-[#D89A06]">
                  Copyright Policy
                </Link>.
              </span>
            </label>
          )}
        </div>

        <div className="flex justify-end gap-3 pt-4 border-t border-border mt-auto">
          {allSuccess ? (
            <Button onClick={handleClose}>Done</Button>
          ) : (
            <>
              <Button variant="outline" onClick={handleClose} disabled={isUploading}>
                Cancel
              </Button>
              <Button
                onClick={handleUploadAll}
                disabled={isUploading || filesData.length === 0 || !copyrightAttested}
              >
                {isUploading ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Processing OCR...
                  </>
                ) : (
                  'Upload to Question Bank'
                )}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
