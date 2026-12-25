import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  reload,
  signOut,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db, googleProvider } from '../lib/firebase';
import { UserProfile, UserPrivateInfo, UserRole } from '../types';
import { ADMIN_EMAIL, isTeacherSubscriptionActive } from '../lib/constants';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrors';

const PENDING_ROLE_KEY = 'edumind_pending_role';
const PENDING_NAME_KEY = 'edumind_pending_name';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  privateInfo: UserPrivateInfo | null;
  authReady: boolean;
  needsOnboarding: boolean;
  isAdmin: boolean;
  isApprovedTeacher: boolean;
  hasActiveTeacherSub: boolean;
  isTeacherEntitled: boolean;
  emailVerified: boolean;
  refreshProfile: () => Promise<void>;
  signInGoogle: (selectedRole?: 'student' | 'teacher') => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (
    email: string,
    password: string,
    displayName: string,
    role: 'student' | 'teacher'
  ) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  checkEmailVerified: () => Promise<boolean>;
  completeOnboarding: (data: {
    displayName: string;
    role: 'student' | 'teacher';
    grade?: string;
    system?: string;
    track?: string;
    governorate?: string;
    age?: number;
    phone?: string;
    bio?: string;
    subjects?: string[];
    experienceYears?: number;
    photoURL?: string;
    photoStoragePath?: string;
  }) => Promise<void>;
  updateProfileInfo: (
    patch: Partial<UserProfile>,
    privatePatch?: Partial<UserPrivateInfo>
  ) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [emailVerified, setEmailVerified] = useState(false);

  const loadUserDocs = useCallback(async (u: User) => {
    setEmailVerified(Boolean(u.emailVerified));
    const userRef = doc(db, 'users', u.uid);
    const privRef = doc(db, 'users', u.uid, 'private', 'info');
    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        // Existing user ALWAYS retains their database role
        const data = snap.data() as UserProfile;
        // CRITICAL BUSINESS RULE: Students are ALWAYS automatically active and 100% free (FREE_STUDENT)
        const normalizedProfile: UserProfile =
          data.role === 'student'
            ? {
                ...data,
                uid: u.uid,
                status: data.status === 'suspended' ? 'suspended' : 'active',
                plan: 'FREE_STUDENT',
                subscriptionStatus: 'free',
              }
            : { ...data, uid: u.uid };
        setProfile(normalizedProfile);
        setNeedsOnboarding(false);
        sessionStorage.removeItem(PENDING_ROLE_KEY);
        sessionStorage.removeItem(PENDING_NAME_KEY);

        try {
          const privSnap = await getDoc(privRef);
          if (privSnap.exists()) {
            setPrivateInfo(privSnap.data() as UserPrivateInfo);
          } else {
            // Safe onboarding migration: ensure private/info doc exists for legacy profiles
            const migratedPriv: UserPrivateInfo = {
              uid: u.uid,
              email: (u.email || '').slice(0, 200),
              subjects: data.subjects || [],
              updatedAt: serverTimestamp(),
            };
            await setDoc(privRef, migratedPriv);
            setPrivateInfo({ ...migratedPriv, updatedAt: new Date() });
          }
        } catch {
          // keep user logged in even if private doc read encounters transient issue
        }
      } else {
        // Bootstrap initial owner admin profile ONLY when verified email matches ADMIN_EMAIL
        if (u.emailVerified && u.email === ADMIN_EMAIL) {
          const batch = writeBatch(db);
          const adminDoc: UserProfile = {
            uid: u.uid,
            displayName: (u.displayName || 'Said Ahmed').slice(0, 100),
            role: 'admin',
            status: 'active',
            photoURL: u.photoURL || '',
            xp: 0,
            level: 1,
            streakDays: 1,
            teacherVerified: true,
            plan: 'institution',
            subscriptionStatus: 'active',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          const adminPriv = {
            uid: u.uid,
            email: u.email,
            bio: 'مؤسس ومدير منصة EDU MIND EGY',
            updatedAt: serverTimestamp(),
          };
          batch.set(userRef, adminDoc);
          batch.set(privRef, adminPriv);
          await batch.commit();
          setProfile({ ...adminDoc, createdAt: new Date(), updatedAt: new Date() });
          setPrivateInfo({ ...adminPriv, updatedAt: new Date() });
          setNeedsOnboarding(false);
        } else {
          setProfile(null);
          setPrivateInfo(null);
          setNeedsOnboarding(true);
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${u.uid}`);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setFirebaseUser(u);
      if (u) {
        try {
          await loadUserDocs(u);
        } catch (err) {
          console.error(err);
        }
      } else {
        setProfile(null);
        setPrivateInfo(null);
        setNeedsOnboarding(false);
        setEmailVerified(false);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadUserDocs]);

  const refreshProfile = useCallback(async () => {
    if (firebaseUser) await loadUserDocs(firebaseUser);
  }, [firebaseUser, loadUserDocs]);

  const signInGoogle = async (selectedRole?: 'student' | 'teacher') => {
    if (selectedRole) {
      sessionStorage.setItem(PENDING_ROLE_KEY, selectedRole);
    }
    const cred = await signInWithPopup(auth, googleProvider);
    setFirebaseUser(cred.user);
    setEmailVerified(Boolean(cred.user.emailVerified));
  };

  const signInEmail = async (email: string, password: string) => {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    setFirebaseUser(cred.user);
    setEmailVerified(Boolean(cred.user.emailVerified));
  };

  const registerEmail = async (
    email: string,
    password: string,
    displayName: string,
    role: 'student' | 'teacher'
  ) => {
    sessionStorage.setItem(PENDING_NAME_KEY, displayName.trim().slice(0, 100));
    sessionStorage.setItem(PENDING_ROLE_KEY, role);

    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    // Update Firebase Auth displayName immediately
    try {
      await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 100) });
    } catch {
      // non-fatal
    }
    // Send verification email right after account creation
    try {
      await sendEmailVerification(cred.user);
    } catch {
      // non-fatal if rate-limited; user can resend from banner
    }
    setFirebaseUser(cred.user);
    setEmailVerified(Boolean(cred.user.emailVerified));
    setNeedsOnboarding(true);
  };

  const resetPassword = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const resendVerificationEmail = async () => {
    if (!auth.currentUser) throw new Error('يجب تسجيل الدخول أولاً.');
    await sendEmailVerification(auth.currentUser);
  };

  const checkEmailVerified = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await reload(auth.currentUser);
    const verified = Boolean(auth.currentUser.emailVerified);
    setEmailVerified(verified);
    if (verified) {
      await auth.currentUser.getIdToken(true);
      await loadUserDocs(auth.currentUser);
    }
    return verified;
  };

  const completeOnboarding: AuthContextValue['completeOnboarding'] = async (data) => {
    if (!firebaseUser) throw new Error('يجب تسجيل الدخول أولاً.');
    const uid = firebaseUser.uid;
    // Admin is NEVER selectable in onboarding
    const safeRole: UserRole = data.role === 'teacher' ? 'teacher' : 'student';
    const isAdminEmail = firebaseUser.emailVerified && firebaseUser.email === ADMIN_EMAIL;
    const finalRole: UserRole = isAdminEmail ? 'admin' : safeRole;
    const initialStatus = finalRole === 'teacher' ? 'pending' : 'active';
    const cleanName = data.displayName.trim().slice(0, 100);

    const userPayload: Record<string, any> = {
      uid,
      displayName: cleanName,
      role: finalRole,
      status: initialStatus,
      photoURL: (data.photoURL || firebaseUser.photoURL || '').slice(0, 600),
      ...(data.photoStoragePath ? { photoStoragePath: data.photoStoragePath.slice(0, 300) } : {}),
      grade: (data.grade || '').slice(0, 80),
      system: (data.system || '').slice(0, 80),
      track: (data.track || '').slice(0, 80),
      governorate: (data.governorate || '').slice(0, 80),
      xp: 0,
      level: 1,
      streakDays: 1,
      teacherVerified: isAdminEmail,
      plan: isAdminEmail ? 'institution' : finalRole === 'student' ? 'FREE_STUDENT' : 'free',
      subscriptionStatus: isAdminEmail ? 'active' : 'free',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const privPayload: Record<string, any> = {
      uid,
      email: (firebaseUser.email || '').slice(0, 200),
      phone: (data.phone || '').slice(0, 40),
      bio: (data.bio || '').slice(0, 1000),
      subjects: (data.subjects || []).slice(0, 20),
      updatedAt: serverTimestamp(),
    };
    if (typeof data.age === 'number' && data.age >= 5 && data.age <= 120) {
      privPayload.age = data.age;
    }
    if (typeof data.experienceYears === 'number' && data.experienceYears >= 0 && data.experienceYears <= 80) {
      privPayload.experienceYears = data.experienceYears;
    }

    try {
      // Atomic commit of public + private profiles so neither can be left orphaned
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', uid), userPayload);
      batch.set(doc(db, 'users', uid, 'private', 'info'), privPayload);
      await batch.commit();

      try {
        await updateProfile(firebaseUser, { displayName: cleanName });
      } catch {
        // non-fatal
      }

      sessionStorage.removeItem(PENDING_NAME_KEY);
      sessionStorage.removeItem(PENDING_ROLE_KEY);
      await loadUserDocs(firebaseUser);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
      throw err;
    }
  };

  const updateProfileInfo: AuthContextValue['updateProfileInfo'] = async (patch, privatePatch) => {
    if (!firebaseUser || !profile) return;
    const uid = firebaseUser.uid;
    try {
      const batch = writeBatch(db);
      const safePatch: Record<string, any> = { updatedAt: serverTimestamp() };
      if (patch.displayName !== undefined) safePatch.displayName = patch.displayName.trim().slice(0, 100);
      if (patch.grade !== undefined) safePatch.grade = patch.grade.slice(0, 80);
      if (patch.system !== undefined) safePatch.system = patch.system.slice(0, 80);
      if (patch.track !== undefined) safePatch.track = patch.track.slice(0, 80);
      if (patch.governorate !== undefined) safePatch.governorate = patch.governorate.slice(0, 80);
      if (patch.photoURL !== undefined) safePatch.photoURL = patch.photoURL.slice(0, 600);
      if (patch.photoStoragePath !== undefined) safePatch.photoStoragePath = patch.photoStoragePath.slice(0, 300);
      batch.update(doc(db, 'users', uid), safePatch);

      if (privatePatch) {
        const privOut: Record<string, any> = { updatedAt: serverTimestamp() };
        if (privatePatch.phone !== undefined) privOut.phone = privatePatch.phone.slice(0, 40);
        if (privatePatch.bio !== undefined) privOut.bio = privatePatch.bio.slice(0, 1000);
        if (privatePatch.subjects !== undefined) privOut.subjects = privatePatch.subjects.slice(0, 20);
        if (typeof privatePatch.age === 'number' && privatePatch.age >= 5 && privatePatch.age <= 120) {
          privOut.age = privatePatch.age;
        }
        if (typeof privatePatch.experienceYears === 'number' && privatePatch.experienceYears >= 0 && privatePatch.experienceYears <= 80) {
          privOut.experienceYears = privatePatch.experienceYears;
        }
        batch.set(doc(db, 'users', uid, 'private', 'info'), { uid, email: firebaseUser.email || '', ...privOut }, { merge: true });
      }

      await batch.commit();

      if (patch.displayName !== undefined || patch.photoURL !== undefined) {
        try {
          await updateProfile(firebaseUser, {
            displayName: patch.displayName !== undefined ? patch.displayName.trim().slice(0, 100) : firebaseUser.displayName,
            photoURL: patch.photoURL !== undefined ? patch.photoURL.slice(0, 600) : firebaseUser.photoURL,
          });
        } catch {
          // non-fatal
        }
      }
      await loadUserDocs(firebaseUser);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      throw err;
    }
  };

  const logout = async () => {
    await signOut(auth);
    setProfile(null);
    setPrivateInfo(null);
    setNeedsOnboarding(false);
    setEmailVerified(false);
  };

  const isAdmin = Boolean(
    profile?.role === 'admin' || (firebaseUser?.emailVerified && firebaseUser?.email === ADMIN_EMAIL)
  );
  const isApprovedTeacher = Boolean(
    isAdmin || (profile?.role === 'teacher' && profile?.status === 'active' && profile?.teacherVerified === true)
  );
  const hasActiveTeacherSub = Boolean(isAdmin || isTeacherSubscriptionActive(profile));
  const isTeacherEntitled = Boolean(isAdmin || (isApprovedTeacher && hasActiveTeacherSub));

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        privateInfo,
        authReady,
        needsOnboarding,
        isAdmin,
        isApprovedTeacher,
        hasActiveTeacherSub,
        isTeacherEntitled,
        emailVerified,
        refreshProfile,
        signInGoogle,
        signInEmail,
        registerEmail,
        resetPassword,
        resendVerificationEmail,
        checkEmailVerified,
        completeOnboarding,
        updateProfileInfo,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
