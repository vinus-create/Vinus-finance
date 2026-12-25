'use client'

import { useState } from 'react'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import TextParser from './TextParser'
import VoiceParser from './VoiceParser'
import ReceiptParser from './ReceiptParser'
import PDFParser from './PDFParser'
import InvestmentParser from './InvestmentParser'
import TransferForm from './TransferForm'
import TransactionPreview from './TransactionPreview'
import type { ParsedTransaction } from '@/lib/ai/parser'
import type { DetectedAccount } from './PDFParser'
import type { IngestMeta } from '@/lib/types/ingest.types'
import { useLang } from '@/lib/i18n/LanguageProvider'
import { useRouter } from 'next/navigation'
import { Icon } from '@/components/ui/icon'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultTab?: string
}

export default function QuickAddSheet({ open, onOpenChange, defaultTab = 'text' }: Props) {
  const [parsed, setParsed] = useState<ParsedTransaction[] | null>(null)
  const [detectedAccount, setDetectedAccount] = useState<DetectedAccount | null>(null)
  const [ingestMeta, setIngestMeta] = useState<IngestMeta | null>(null)
  const { t, L } = useLang()
  const router = useRouter()

  function handleParsed(transactions: ParsedTransaction[], acct?: DetectedAccount | null, meta?: IngestMeta | null) {
    setParsed(transactions)
    setDetectedAccount(acct ?? null)
    setIngestMeta(meta ?? null)
  }

  function handleDiscard() {
    setParsed(null)
    setDetectedAccount(null)
    setIngestMeta(null)
  }

  function handleSaved() {
    setParsed(null)
    setDetectedAccount(null)
    setIngestMeta(null)
    onOpenChange(false)
    router.refresh()
  }

  // Reset parsed state when sheet closes
  function handleOpenChange(next: boolean) {
    if (!next) { setParsed(null); setDetectedAccount(null); setIngestMeta(null) }
    onOpenChange(next)
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="bottom"
        className="rounded-t-2xl max-h-[88dvh] overflow-y-auto"
        showCloseButton={!parsed}
      >
        <SheetHeader className="px-4 pt-2">
          <SheetTitle>
            {parsed ? t.qa_review : t.qa_add}
          </SheetTitle>
        </SheetHeader>

        {parsed ? (
          <TransactionPreview
            transactions={parsed}
            detectedAccount={detectedAccount}
            ingestMeta={ingestMeta}
            onDiscard={handleDiscard}
            onSaved={handleSaved}
          />
        ) : (
          <Tabs defaultValue={defaultTab} className="px-4 pb-4 mt-2">
            <TabsList className="w-full grid grid-cols-6 mb-4 !h-auto p-1">
              <TabsTrigger value="text" className="text-xs py-2 flex-col gap-0.5 h-auto">
                <span><Icon e="✍️" /></span>
                <span>{t.qa_text}</span>
              </TabsTrigger>
              <TabsTrigger value="voice" className="text-xs py-2 flex-col gap-0.5 h-auto">
                <span><Icon e="🎤" /></span>
                <span>{t.qa_voice}</span>
              </TabsTrigger>
              <TabsTrigger value="receipt" className="text-xs py-2 flex-col gap-0.5 h-auto">
                <span><Icon e="📷" /></span>
                <span>{t.qa_receipt}</span>
              </TabsTrigger>
              <TabsTrigger value="pdf" className="text-xs py-2 flex-col gap-0.5 h-auto">
                <span><Icon e="📄" /></span>
                <span>{t.qa_pdf}</span>
              </TabsTrigger>
              <TabsTrigger value="investment" className="text-xs py-2 flex-col gap-0.5 h-auto">
                <span><Icon e="📈" /></span>
                <span>{t.qa_investment}</span>
              </TabsTrigger>
              <TabsTrigger value="transfer" className="text-xs py-2 flex-col gap-0.5 h-auto">
                <span><Icon e="↔️" /></span>
                <span>{L('转账')}</span>
              </TabsTrigger>
            </TabsList>
            <TabsContent value="text">
              <TextParser onParsed={handleParsed} />
            </TabsContent>
            <TabsContent value="voice">
              <VoiceParser onParsed={handleParsed} />
            </TabsContent>
            <TabsContent value="receipt">
              <ReceiptParser onParsed={handleParsed} />
            </TabsContent>
            <TabsContent value="pdf">
              <PDFParser onParsed={handleParsed} onSaved={handleSaved} />
            </TabsContent>
            <TabsContent value="investment">
              <InvestmentParser onParsed={() => {}} />
            </TabsContent>
            <TabsContent value="transfer">
              <TransferForm onSaved={handleSaved} />
            </TabsContent>
          </Tabs>
        )}
      </SheetContent>
    </Sheet>
  )
}
