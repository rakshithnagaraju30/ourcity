package `in`.ourcity.driver.data

import org.junit.Assert.*
import org.junit.Test

class DriverContractsTest {
    @Test fun taskPaginationDeduplicatesSpotsWhileAdvancingRows() {
        val sample = """{"total":4,"items":[{"id":"a","task_id":"spot-a","lat":1,"lng":2,
            "status":"in_progress","created_at":"2026-11-28T00:00:00Z","severity":4,
            "category":"garbage_pile","ward_name":"Kogilu","ward_code":"21","position":1}]}"""
        val page = driverJson.decodeFromString<TaskPage>(sample)
        val first = page.items.single()
        val next = TaskPage(4, listOf(first.copy(id = "another-observation"), first.copy(task_id = "spot-b")))
        val merged = page.append(next)
        assertEquals(listOf("spot-a", "spot-b"), merged.items.map { it.task_id })
        assertEquals(3, merged.offset)
        assertTrue(merged.hasMore)
        assertEquals("Critical", first.severityLabel)
        assertEquals("In progress", first.statusLabel)
    }

    @Test fun queueRoundTripPreservesOwnerGpsAndIdempotencyKey() {
        val job = CleanupJob("job", "report", "spot", "worker", "Landmark",
            Fix(13.1, 77.6, 12f, 1700000000000), 1700000000030)
        val upload = Upload(job)
        val persisted = driverJson.encodeToString(Upload.serializer(), upload)
        val restored = driverJson.decodeFromString<Upload>(persisted)
        assertEquals(upload, restored)
        assertTrue(restored.pending)
        assertFalse(restored.copy(state = "Submitted").pending)
    }

    @Test fun workerContextDecodesWardIdsAndProofSettings() {
        val worker = driverJson.decodeFromString<WorkerContext>("""{
            "worker_id":"worker","wards":[1000],"vehicles":[],"proof_radius_m":100,
            "proof_accuracy_m":35,"submitted_today":2
        }""")
        assertEquals(listOf(1000L), worker.wards)
        assertEquals(100.0, worker.proof_radius_m, 0.0)
        assertEquals(35f, worker.proof_accuracy_m)
    }
}
