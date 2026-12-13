import type { Metadata } from "next";
import { CreateMeeting } from "@/features/create-meeting";
export const metadata: Metadata = { title: "New meeting" };
export default function NewMeeting() { return <CreateMeeting />; }
