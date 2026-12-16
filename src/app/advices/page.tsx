import type { Metadata } from "next";
import AdviceGenerator from "@/components/AdviceGenerator";

export const metadata: Metadata = { title: "Payment Advices - Uniterm Payables" };

export default function AdvicesPage() {
  return <AdviceGenerator />;
}
