import json
import os
import re

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
checkpoint_json = os.path.join(PROJECT_ROOT, "public", "UNN_2026_2027_Enrichment_Checkpoint.json")
vcf_out_dir = os.path.join(PROJECT_ROOT, "public", "vcf_contacts")
os.makedirs(vcf_out_dir, exist_ok=True)

with open(checkpoint_json, "r", encoding="utf-8") as f:
    checkpoint = json.load(f)

# Group verified candidates by Department
depts = {}
for reg, item in checkpoint.items():
    phone = item.get("phoneNumber") or ""
    if not phone or phone == "Not Listed":
        continue
    dept = item.get("department") or "General"
    dept_clean = re.sub(r'[^a-zA-Z0-9_\- ]+', '', dept).strip()
    if dept_clean not in depts:
        depts[dept_clean] = []
    depts[dept_clean].append(item)

print(f"Loaded {len(checkpoint)} total records. Found {len(depts)} departments with verified phone numbers.")

# Master KingSok Business Contact Card
KINGSOK_VCARD = """BEGIN:VCARD
VERSION:3.0
FN:★ Big Brother KingSok (UNN Campus Guide & Lodges)
N:KingSok;Big Brother;;;
ORG:KINGSOK ECOSYSTEM
TITLE:UNN Freshers Companion & Real Estate Concierge
TEL;TYPE=CELL,VOICE:+2348000000000
NOTE:Official UNN Freshers Guide - Lodges, Accommodation, Clearance & Campus Tours.
END:VCARD
"""

generated_count = 0
for dept_name, cand_list in depts.items():
    safe_filename = dept_name.replace(" ", "_")[:40] + "_Freshers_2026.vcf"
    vcf_path = os.path.join(vcf_out_dir, safe_filename)
    
    with open(vcf_path, "w", encoding="utf-8") as f:
        # KingSok is contact #1
        f.write(KINGSOK_VCARD)
        
        # Each student
        for c in cand_list:
            name = c.get("candidateName", "Student")
            phone = c.get("phoneNumber", "")
            reg = c.get("jambRegNumber", "")
            
            # Format: [Dept] - Full Name
            formatted_fn = f"{dept_name[:12]} - {name}"
            
            vcard = f"""BEGIN:VCARD
VERSION:3.0
FN:{formatted_fn}
N:{name};;;;
ORG:UNN Class of 2026/2027 - {dept_name}
TEL;TYPE=CELL,VOICE:{phone}
NOTE:JAMB: {reg} | Admitted into {dept_name} (UNN 2026/2027)
END:VCARD
"""
            f.write(vcard)
            
    generated_count += 1

print(f"Successfully generated {generated_count} departmental VCF contact packages in {vcf_out_dir}!")
