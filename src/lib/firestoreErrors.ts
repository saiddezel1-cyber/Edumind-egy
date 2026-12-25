import { auth } from './firebase';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function getFriendlyErrorMessage(error: unknown, context?: 'group' | 'exam' | 'payment' | 'auth'): string {
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.includes('Quota exceeded')) {
    return 'تم تجاوز حصة القراءة أو الكتابة اليومية المجانية لقاعدة البيانات. تُعاد الحصة تلقائياً في اليوم التالي.';
  }
  if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('unavailable') || msg.includes('offline')) {
    return context === 'group'
      ? 'حدث خطأ في الاتصال أثناء تحميل المجموعة، يرجى التحقق من الإنترنت والمحاولة مرة أخرى.'
      : 'تعذر الاتصال بالخادم حالياً، يرجى التحقق من اتصالك بالإنترنت والمحاولة مرة أخرى.';
  }
  if (msg.includes('auth/id-token-expired') || msg.includes('auth/user-token-expired')) {
    return 'انتهت صلاحية جلستك، يرجى تسجيل الدخول مجدداً.';
  }
  if (msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied')) {
    if (context === 'group') {
      return 'أنت لست عضواً معتمداً في هذه المجموعة أو لم يوافق المدرس على انضمامك بعد.';
    }
    if (context === 'exam') {
      return 'هذا الامتحان غير متاح لحسابك حالياً أو يتطلب عضوية معتمدة في المجموعة المستهدفة.';
    }
    if (context === 'payment') {
      return 'لا تملك الصلاحية لتعديل حالة طلب الدفع. مراجعة طلبات فودافون كاش متاحة للإدارة فقط.';
    }
    return 'لا تملك الصلاحية لتنفيذ هذه العملية. يرجى التأكد من تسجيل الدخول بحساب مفعّل.';
  }
  if (msg.includes('not-found') || msg.includes('لم يتم العثور')) {
    if (context === 'group') return 'كود الانضمام غير صحيح أو هذه المجموعة غير متاحة حالياً.';
  }
  if (msg.includes('auth/popup-closed-by-user')) {
    return 'تم إغلاق نافذة تسجيل الدخول قبل الإكمال.';
  }
  if (msg.includes('auth/operation-not-allowed')) {
    return 'تسجيل الدخول بالبريد وكلمة المرور غير مفعّل في إعدادات Firebase Console حالياً. يمكنك استخدام الدخول عبر Google فوراً.';
  }
  if (msg.includes('auth/invalid-credential') || msg.includes('auth/wrong-password')) {
    return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  }
  if (msg.includes('auth/email-already-in-use')) {
    return 'هذا البريد الإلكتروني مسجل بالفعل.';
  }
  if (msg.includes('auth/weak-password')) {
    return 'كلمة المرور ضعيفة — استخدم 6 أحرف أو أرقام على الأقل.';
  }
  try {
    const parsed = JSON.parse(msg);
    if (parsed?.error) return getFriendlyErrorMessage(parsed.error, context);
  } catch {
    // not JSON
  }
  return msg.length > 200 ? 'حدث خطأ غير متوقع، يرجى المحاولة مرة أخرى.' : msg;
}
