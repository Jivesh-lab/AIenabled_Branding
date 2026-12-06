import { redirect } from "next/navigation";

export default function SuperAdminIndexPage() {
  redirect("/workspace/super-admin/dashboard");
}
