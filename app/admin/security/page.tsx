"use client";
import Only from "@/components/Only";
import { SecurityPage } from "@/components/TwoStep";
export default function Page() { return <Only roles={["admin"]}><SecurityPage /></Only>; }
