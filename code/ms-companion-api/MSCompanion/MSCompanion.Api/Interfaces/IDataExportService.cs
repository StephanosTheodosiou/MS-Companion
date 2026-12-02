using MSCompanion.Api.Dto;

namespace MSCompanion.Api.Interfaces;

public interface IDataExportService
{
    Task<ServiceResult<PatientExportFile>> ExportAsync(Guid userId, CancellationToken ct = default);
}
