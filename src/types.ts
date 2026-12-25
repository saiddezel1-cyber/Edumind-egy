export type UserRole = 'student' | 'teacher' | 'admin';
export type EducationSystem = 'ثانوي عام' | 'بكالوريا مصرية';
export type PlanId = 'FREE_STUDENT' | 'free' | 'student_premium' | 'teacher_pro' | 'institution';

export interface UserProfile {
  uid: string;
  displayName: string;
  role: UserRole;
  status: 'active' | 'pending' | 'suspended';
  photoURL?: string;
  photoStoragePath?: string;
  grade?: string;
  system?: string;
  track?: string;
  governorate?: string;
  subjects?: string[];
  age?: number;
  xp: number;
  level: number;
  streakDays: number;
  teacherVerified?: boolean;
  emailVerified?: boolean;
  plan: PlanId;
  subscriptionStatus?: 'free' | 'active' | 'expired' | 'revoked';
  subscriptionStart?: any;
  subscriptionExpiresAt?: any;
  adminNotes?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  phone?: string;
  age?: number;
  bio?: string;
  subjects?: string[];
  experienceYears?: number;
  updatedAt?: any;
}

export interface GroupDoc {
  id: string;
  name: string;
  subject: string;
  grade: string;
  system: string;
  description?: string;
  teacherId: string;
  teacherName: string;
  joinCode?: string;
  requiresApproval?: boolean;
  callStatus: 'inactive' | 'scheduled' | 'live' | 'ended';
  callScheduledAt?: string;
  callRoomId?: string;
  memberCount: number;
  archived: boolean;
  createdAt?: any;
  updatedAt?: any;
}

export interface GroupMember {
  id: string;
  groupId?: string;
  teacherId?: string;
  studentId: string;
  studentName: string;
  status: 'pending' | 'approved' | 'rejected';
  joinedAt?: any;
}

export interface JoinedGroupEntry {
  groupId: string;
  groupName?: string;
  subject?: string;
  teacherName?: string;
  status?: 'pending' | 'approved' | 'rejected';
  joinedAt?: any;
}

export interface GroupAnnouncement {
  id: string;
  authorId: string;
  authorName: string;
  title: string;
  body: string;
  kind: 'announcement' | 'assignment' | 'file';
  createdAt?: any;
}

export interface PdfFileDoc {
  id: string;
  ownerId: string;
  ownerName: string;
  title: string;
  fileName: string;
  subject: string;
  grade: string;
  folder?: string;
  groupId?: string;
  groupIds?: string[];
  visibility?: 'private' | 'group' | 'shared';
  mimeType?: string;
  fileSize?: number;
  storagePath?: string;
  downloadUrl?: string;
  pageCount: number;
  status: 'uploading' | 'processing' | 'ready' | 'failed';
  errorMessage?: string;
  summary?: string;
  chunkCount: number;
  embeddingModel?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface ExamAccessDoc {
  examId: string;
  groupId?: string;
  groupIds?: string[];
  isPublic?: boolean;
  teacherId: string;
  status?: string;
  grantedAt?: any;
}

export interface AdminPrivateNoteDoc {
  uid: string;
  notes: string;
  updatedBy: string;
  updatedAt?: any;
}

export interface LeaderboardEntryDoc {
  id: string;
  userId: string;
  displayName: string;
  subject: string;
  score: number;
  total: number;
  scorePct: number;
  xpEarned?: number;
  updatedAt?: any;
}

export interface PdfChunkDoc {
  id: string;
  ownerId: string;
  pageNumber: number;
  sectionTitle?: string;
  content: string;
  embedding?: number[];
}

export type QuestionType = 'mcq' | 'true_false' | 'fill_blank' | 'short_answer' | 'essay' | 'matching' | 'ordering';

/** Student-safe question shape — NEVER contains correctAnswer, rubric, or explanation */
export interface ExamQuestionDoc {
  id?: string;
  order: number;
  type: QuestionType;
  text: string;
  options?: string[];
  /** Present only in teacher builder draft or teacher-authorized answerKeys collection */
  correctAnswer?: string;
  rubric?: string;
  explanation?: string;
  sourceRef?: string;
  difficulty: 'easy' | 'medium' | 'hard';
  points: number;
}

export interface ExamAnswerKeyDoc {
  id?: string;
  order: number;
  type: QuestionType;
  correctAnswer: string;
  rubric?: string;
  explanation?: string;
  sourceRef?: string;
  points: number;
}

export interface ExamDoc {
  id: string;
  title: string;
  subject: string;
  grade: string;
  system: string;
  groupId?: string;
  targetGroupIds?: string[];
  isPublic?: boolean;
  teacherId: string;
  teacherName: string;
  sourceMode: 'manual' | 'ai' | 'pdf';
  durationMinutes: number;
  questionCount: number;
  totalPoints: number;
  maxAttempts?: number;
  availableFrom?: string;
  availableUntil?: string;
  shuffleQuestions?: boolean;
  shuffleOptions?: boolean;
  allowBackNavigation?: boolean;
  showResult?: boolean;
  showAnswers?: boolean;
  instructions?: string;
  status: 'draft' | 'scheduled' | 'live' | 'completed' | 'archived';
  createdAt?: any;
  updatedAt?: any;
}

export interface SubmissionDoc {
  id: string;
  examId: string;
  examTitle: string;
  subject: string;
  studentId: string;
  studentName: string;
  teacherId: string;
  groupId?: string;
  answers?: Record<string, string>;
  questionScores?: Record<string, number>;
  score: number;
  maxScore: number;
  status: 'in_progress' | 'submitted' | 'graded';
  needsManualReview: boolean;
  tabLeaveCount: number;
  teacherNote?: string;
  submittedAt?: any;
  updatedAt?: any;
}

export interface AiConversationDoc {
  id: string;
  userId: string;
  title: string;
  subject?: string;
  createdAt?: any;
  updatedAt?: any;
}

export interface AiTelemetry {
  model: string;
  taskType: string;
  ttftMs?: number;
  totalMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  retries?: number;
}

export interface AiMessageDoc {
  id?: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: string[];
  telemetry?: AiTelemetry;
  createdAt?: any;
}

export interface GameQuestionDoc {
  id: string;
  subject: string;
  grade: string;
  system: string;
  lesson?: string;
  difficulty: 'easy' | 'medium' | 'hard';
  type: 'mcq' | 'true_false' | 'fill_blank';
  text: string;
  options?: string[];
  correctAnswer: string;
  explanation?: string;
  approved: boolean;
  createdBy: string;
  createdAt?: any;
}

export interface GameSessionDoc {
  id: string;
  userId: string;
  userName: string;
  subject: string;
  gameType: string;
  score: number;
  total: number;
  xpEarned: number;
  createdAt?: any;
}

export interface CompetitionDoc {
  id: string;
  title: string;
  description?: string;
  system: string;
  grade: string;
  subject: string;
  mcqCount: number;
  fillCount: number;
  essayCount: number;
  status: 'upcoming' | 'open' | 'closed';
  startDate?: string;
  endDate?: string;
  updatedAt?: any;
}

export interface CertificateDoc {
  id: string;
  studentId: string;
  studentName: string;
  title: string;
  competitionTitle?: string;
  scoreLabel?: string;
  verificationCode: string;
  issuedAt?: any;
}

export interface NotificationDoc {
  id: string;
  userId: string;
  title: string;
  body: string;
  type:
    | 'exam'
    | 'group'
    | 'call'
    | 'result'
    | 'mission'
    | 'certificate'
    | 'payment'
    | 'subscription'
    | 'teacher_approval'
    | 'system';
  read: boolean;
  linkTab?: string;
  createdAt?: any;
}

export interface SubscriptionPlanDoc {
  id: string;
  name: string;
  audience: string;
  priceEgp: number;
  durationDays?: number;
  aiDailyLimit: number;
  features?: string[];
  active: boolean;
  updatedAt?: any;
}

export interface PaymentSettingsDoc {
  enabled: boolean;
  recipientNumber: string;
  accountHolderName?: string;
  instructions: string;
  requireReceipt: boolean;
  maxReceiptSizeMb?: number;
  updatedAt?: any;
}

export interface PaymentRequestDoc {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  userPhotoURL?: string;
  planId: PlanId;
  planName: string;
  amountEgp: number;
  durationDays: number;
  transactionRef: string;
  transactionRefLower?: string;
  senderPhone: string;
  receiptUrl?: string;
  receiptStoragePath: string;
  receiptMimeType?: string;
  receiptSizeBytes?: number;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  adminNote?: string;
  reviewedBy?: string;
  reviewedAt?: any;
  createdAt?: any;
  updatedAt?: any;
}

export interface SubscriptionEventDoc {
  id: string;
  userId: string;
  planId: PlanId;
  action: 'activated' | 'extended' | 'shortened' | 'changed' | 'revoked' | 'granted_free';
  durationDays?: number;
  expiresAt?: any;
  reason?: string;
  paymentRequestId?: string;
  actorUid: string;
  createdAt?: any;
}

export interface AuditLogDoc {
  id: string;
  actorUid: string;
  actorEmail?: string;
  action: string;
  targetType: 'user' | 'group' | 'payment' | 'subscription' | 'teacher' | 'exam' | 'system';
  targetId: string;
  details?: string;
  createdAt?: any;
}

export interface MissionDef {
  id: string;
  title: string;
  description: string;
  xpReward: number;
  period: 'daily' | 'weekly';
  target: number;
  metric: 'games' | 'exams' | 'ai' | 'score80';
}

export interface HealthStatus {
  ok: boolean;
  geminiConfigured: boolean;
  firebaseAdminAuthReady: boolean;
  firebaseAdminDbReady: boolean;
  storageAdminReady?: boolean;
  livekitConfigured: boolean;
  turnConfigured: boolean;
  paymobConfigured: boolean;
  freeMode?: boolean;
  vodafoneCashConfigured?: boolean;
  pinConfigured?: boolean;
  pinSecretStable?: boolean;
  models: {
    chat: string;
    reasoning: string;
    document: string;
    grading: string;
    exam: string;
    embedding: string;
  };
}
