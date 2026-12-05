import prisma from "../db/db.js";

class ZReportService {
  static async getNextNumber() {
    const sequence = await prisma.zReportSequence.upsert({
      where: { id: "thermal-report" },
      create: { id: "thermal-report", lastNumber: 1 },
      update: { lastNumber: { increment: 1 } },
      select: { lastNumber: true },
    });

    return {
      zNumber: `Z-${String(sequence.lastNumber).padStart(6, "0")}`,
      sequence: sequence.lastNumber,
    };
  }
}

export default ZReportService;
