import type { Metadata } from "next";
import PageContainer from "@/components/shared/PageContainer";
import MentorshipWorkspace from "./_components/MentorshipWorkspace";

export const metadata: Metadata = {
  title: "Mentorship | DBIT Incubation Centre",
};

export default function StudentMentorshipPage() {
  return (
    <PageContainer
      title="Mentorship"
      description="Get matched with a mentor through the AI recommendations, or browse the mentor directory and choose one yourself. A mentor proposes the first meeting; you confirm it before a coordinator approves the allocation."
    >
      <MentorshipWorkspace />
    </PageContainer>
  );
}
