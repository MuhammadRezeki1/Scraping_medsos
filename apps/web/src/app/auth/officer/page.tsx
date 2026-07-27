import { redirect } from "next/navigation";

export default function OfficerAuthRedirectPage() {
  redirect("/login");
}
