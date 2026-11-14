/**
 * Settings → Personal → Profile (owner decision of 2026-10-07): the person's display name and
 * picture, shown in the sidebar footer, on Home and wherever the session name is used.
 *
 * The picture is editable everywhere (PNG, JPEG or WebP, up to 512 KB). The name is editable on
 * the local Docker stack; with a directory account (Azure) it is shown read-only so nobody can
 * pose as a colleague. A server without profiles (or a failed read) shows no section.
 */
import { organizationName } from "../pack/wording";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { Upload, Trash2 } from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Button,
  DialogSection,
  Input,
  Label,
  Text,
  initialsOf,
  toast,
} from "@elabs-ai/components-ui";
import {
  AVATAR_MAX_BYTES,
  AVATAR_TYPES,
  ProfileError,
  PROFILE_ERRORS,
  profileActions,
  profileStore,
  useProfile,
} from "../managed/profile/profile-store";
import { inkWash, personInk } from "../comments/marks/ink";
import { useManagedSession } from "../managed/session";

export const PROFILE_LABELS = {
  title: "Profile",
  description: "How you appear to others in Atlas.",
  name: "Display name",
  nameHint: "Shown in the sidebar, on Home and next to your work.",
  directoryHint:
    "Your name comes from your directory account, so it is shown here but cannot be changed.",
  save: "Save name",
  saved: "Name saved",
  picture: "Profile picture",
  pictureHint: `PNG, JPEG or WebP, up to ${AVATAR_MAX_BYTES / 1024} KB.`,
  upload: "Upload picture",
  replace: "Replace picture",
  remove: "Remove picture",
  pictureSaved: "Picture updated",
  pictureRemoved: "Picture removed",
  paused: `Changing your profile is paused while Atlas cannot reach the ${organizationName} directory.`,
} as const;

export function ProfileSection({
  paused,
  id,
}: {
  /** Directory-outage grace: writes are refused, so none are offered. */
  paused: boolean;
  id?: string;
}) {
  const status = useSyncExternalStore(
    profileStore.subscribe,
    () => profileStore.get().status,
    () => profileStore.get().status,
  );
  const profile = useProfile();
  // The person's own colour, as their avatar has it everywhere (owner decision 2026-10-29).
  const subjectId = useManagedSession()?.subject.id ?? null;
  const inputId = useId();
  const hintId = useId();
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void profileActions.load(true);
  }, []);

  if (!profile || status === "unavailable") return null;
  const draft = name ?? profile.displayName;
  const trimmed = draft.trim();
  const changed = trimmed !== profile.displayName;
  const locked = paused || busy;

  async function run(task: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await task();
      setName(null);
      toast(done);
    } catch (failure) {
      setError(
        failure instanceof ProfileError
          ? failure.message
          : PROFILE_ERRORS.generic,
      );
    } finally {
      setBusy(false);
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (changed && trimmed)
      void run(() => profileActions.saveName(trimmed), PROFILE_LABELS.saved);
  };

  return (
    <DialogSection
      id={id}
      data-settings-section="profile"
      title={PROFILE_LABELS.title}
      description={PROFILE_LABELS.description}
    >
      <div className="flex items-center gap-4">
        <Avatar className="size-16" data-slot="profile-avatar">
          {profile.avatarUrl ? (
            <AvatarImage src={profile.avatarUrl} alt="" />
          ) : null}
          <AvatarFallback
            className="text-lg"
            style={subjectId ? inkWash(personInk(subjectId)) : undefined}
          >
            {initialsOf(profile.displayName)}
          </AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-col gap-2">
          <Text as="div" className="font-medium">
            {PROFILE_LABELS.picture}
          </Text>
          <div className="flex flex-wrap gap-2">
            <input
              ref={file}
              type="file"
              hidden
              accept={AVATAR_TYPES.join(",")}
              data-slot="profile-avatar-input"
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                event.target.value = "";
                if (chosen)
                  void run(
                    () => profileActions.uploadAvatar(chosen),
                    PROFILE_LABELS.pictureSaved,
                  );
              }}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={locked}
              onClick={() => file.current?.click()}
            >
              <Upload aria-hidden="true" />
              {profile.avatarUrl
                ? PROFILE_LABELS.replace
                : PROFILE_LABELS.upload}
            </Button>
            {profile.avatarUrl ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={locked}
                onClick={() =>
                  void run(
                    () => profileActions.removeAvatar(),
                    PROFILE_LABELS.pictureRemoved,
                  )
                }
              >
                <Trash2 aria-hidden="true" />
                {PROFILE_LABELS.remove}
              </Button>
            ) : null}
          </div>
          <Text variant="caption" tone="muted">
            {PROFILE_LABELS.pictureHint}
          </Text>
        </div>
      </div>
      <form className="flex flex-col gap-2" onSubmit={submit}>
        <Label htmlFor={inputId}>{PROFILE_LABELS.name}</Label>
        <div className="flex gap-2">
          <Input
            id={inputId}
            value={draft}
            maxLength={128}
            disabled={!profile.nameEditable || locked}
            readOnly={!profile.nameEditable}
            aria-describedby={hintId}
            onChange={(event) => setName(event.target.value)}
          />
          {profile.nameEditable ? (
            <Button
              type="submit"
              variant="outline"
              disabled={locked || !changed || !trimmed}
            >
              {PROFILE_LABELS.save}
            </Button>
          ) : null}
        </div>
        <Text id={hintId} variant="caption" tone="muted">
          {profile.nameEditable
            ? PROFILE_LABELS.nameHint
            : PROFILE_LABELS.directoryHint}
        </Text>
      </form>
      {paused ? (
        <Text variant="caption" tone="muted">
          {PROFILE_LABELS.paused}
        </Text>
      ) : null}
      {error ? (
        <Text role="alert" variant="caption" className="text-destructive">
          {error}
        </Text>
      ) : null}
    </DialogSection>
  );
}
