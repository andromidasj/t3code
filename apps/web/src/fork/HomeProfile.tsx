import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { BoardHeaderMenu } from "./boardRows";

const Profile = Schema.Literals(["personal", "work"]);
export type HomeProfile = typeof Profile.Type;
export function useHomeProfile() {
  return useLocalStorage<HomeProfile, HomeProfile>("t3code:fork:home-profile", "personal", Profile);
}

export function HomeProfilePicker({ compact = false }: { compact?: boolean }) {
  const gt = useGT();
  const [profile, save] = useHomeProfile();
  return (
    <BoardHeaderMenu<HomeProfile>
      label={gt`Home profile`}
      compact={compact}
      value={profile}
      options={[
        { value: "personal", label: gt`Personal` },
        { value: "work", label: gt`Work` },
      ]}
      onChange={save}
    />
  );
}
