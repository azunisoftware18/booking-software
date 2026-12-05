import TicketService from "../services/ticket.service.js";
import BookingService from "../services/booking.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";

class TicketController {
  static async getAll(req, res) {
    const tickets = await TicketService.getAllTickets();

    return res.status(200).json({
      success: true,
      message: "Tickets fetched successfully",
      data: tickets,
    });
  }
  static async download(req, res) {
    const { bookingId } = req.params;
    const format = req.query.format === "a4" ? "a4" : "thermal";

    const pdfBuffer = await TicketService.generatePDF(bookingId, { format });

    res.setHeader("Content-Type", "application/pdf");

    res.setHeader(
      "Content-Disposition",
      `attachment; filename=ticket-${bookingId}.pdf`
    );

    res.send(pdfBuffer);
  }
  static async downloadPublic(req, res) {
    const { bookingId } = req.params;
    await BookingService.getPublicReceipt(bookingId, req.query.receiptToken);

    const format = req.query.format === "a4" ? "a4" : "thermal";
    const pdfBuffer = await TicketService.generatePDF(bookingId, { format });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=ticket-${bookingId}.pdf`,
    );
    res.send(pdfBuffer);
  }
  static async scanTicket(req, res) {
    const data = await TicketService.scanTicket(req.body);

    return res.json(ApiResponse.success(data, "Ticket scanned successfully"));
  }
}

export default TicketController;
