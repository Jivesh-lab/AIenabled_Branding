import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";

const ROLE_HOME: Record<string, string> = {
  student: "/workspace/student/dashboard",
  faculty: "/workspace/faculty/dashboard",
  mentor: "/workspace/mentor/dashboard",
  investor: "/workspace/investor/dashboard",
  industry: "/workspace/industry/dashboard",
  admin: "/workspace/admin/dashboard",
  super_admin: "/workspace/super-admin/dashboard",
};

export default async function WorkspaceIndexPage() {
  const session = await getServerSession(authOptions);
  const role = session?.user?.role;
  redirect((role && ROLE_HOME[role]) || "/login");
}

