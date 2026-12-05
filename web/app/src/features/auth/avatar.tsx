import { useEffect, useState } from "react";

export interface UserProfileData {
  avatarType: "identicon" | "upload";
  avatarSeed: string;
  avatarColor: string;
  avatarImageData?: string | null;
}

const STORAGE_KEY = "tester_user_profile";
const PROFILE_EVENT = "tester_profile_updated";

export const DEFAULT_AVATAR_COLORS = [
  { name: "Charcoal", hex: "#111111" },
  { name: "Slate", hex: "#475569" },
  { name: "Emerald", hex: "#059669" },
  { name: "Indigo", hex: "#4f46e5" },
  { name: "Rose", hex: "#e11d48" },
  { name: "Amber", hex: "#d97706" },
  { name: "Cyan", hex: "#0891b2" },
];

export function generateIdenticonMatrix(seed: string): boolean[][] {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }

  const matrix: boolean[][] = [];
  for (let row = 0; row < 5; row++) {
    const r: boolean[] = [];
    for (let col = 0; col < 3; col++) {
      const bit = ((hash >> (row * 3 + col)) & 1) === 1;
      r.push(bit);
    }
    // Mirror col 1 to 3, and col 0 to 4
    matrix.push([r[0]!, r[1]!, r[2]!, r[1]!, r[0]!]);
  }
  return matrix;
}

export function Identicon({
  seed,
  size = 40,
  foreground = "#111111",
  background = "#f6f6f6",
  className = "",
}: {
  seed: string;
  size?: number;
  foreground?: string;
  background?: string;
  className?: string;
}) {
  const matrix = generateIdenticonMatrix(seed || "default");
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 5 5"
      className={className}
      style={{ backgroundColor: background }}
      aria-label="Identicon avatar"
    >
      {matrix.map((row, r) =>
        row.map((cell, c) =>
          cell ? (
            <rect key={`${r}-${c}`} x={c} y={r} width="1" height="1" fill={foreground} />
          ) : null,
        ),
      )}
    </svg>
  );
}

export function getUserProfile(fallbackEmail?: string | null): UserProfileData {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfileData>;
      return {
        avatarType: parsed.avatarType || "identicon",
        avatarSeed: parsed.avatarSeed || fallbackEmail || "user",
        avatarColor: parsed.avatarColor || "#111111",
        avatarImageData: parsed.avatarImageData || null,
      };
    }
  } catch {
    // Ignore parse errors
  }

  return {
    avatarType: "identicon",
    avatarSeed: fallbackEmail || "user",
    avatarColor: "#111111",
    avatarImageData: null,
  };
}

export function saveUserProfile(data: Partial<UserProfileData>): void {
  const current = getUserProfile();
  const next = { ...current, ...data };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  window.dispatchEvent(new Event(PROFILE_EVENT));
}

export function useUserProfile(
  fallbackEmail?: string | null,
): [UserProfileData, (update: Partial<UserProfileData>) => void] {
  const [profile, setProfile] = useState<UserProfileData>(() => getUserProfile(fallbackEmail));

  useEffect(() => {
    const handleUpdate = () => {
      setProfile(getUserProfile(fallbackEmail));
    };
    window.addEventListener(PROFILE_EVENT, handleUpdate);
    return () => window.removeEventListener(PROFILE_EVENT, handleUpdate);
  }, [fallbackEmail]);

  const updateProfile = (update: Partial<UserProfileData>) => {
    saveUserProfile(update);
    setProfile((prev) => ({ ...prev, ...update }));
  };

  return [profile, updateProfile];
}

export function UserAvatar({
  profile,
  initials = "U",
  size = 32,
  className = "",
}: {
  profile?: UserProfileData | null;
  initials?: string;
  size?: number;
  className?: string;
}) {
  if (profile?.avatarType === "upload" && profile.avatarImageData) {
    return (
      <img
        src={profile.avatarImageData}
        alt="User profile"
        className={`object-cover ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }

  if (profile?.avatarType === "identicon") {
    return (
      <Identicon
        seed={profile.avatarSeed}
        size={size}
        foreground={profile.avatarColor}
        className={className}
      />
    );
  }

  return (
    <div
      className={`flex items-center justify-center bg-subtle text-caption font-semibold text-primary ${className}`}
      style={{ width: size, height: size }}
    >
      {initials}
    </div>
  );
}
